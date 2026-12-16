package cn.studev.device

import android.content.Context
import android.os.Build
import android.provider.CalendarContract
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.BuildConfig
import cn.studev.data.AcademicRepository
import cn.studev.data.ScheduleSource
import cn.studev.me.PersonalSettings
import cn.studev.timetable.personal.*
import cn.studev.timetable.ExamAttendance
import cn.studev.world.CampusDay
import cn.studev.world.LabChoices
import cn.studev.world.Labs
import cn.studev.world.LineEvent
import cn.studev.world.Task
import cn.studev.world.TaskDeadline
import cn.studev.world.TaskSuggestion
import cn.studev.world.CampusLine
import cn.studev.world.startsAt
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CalendarSyncTest {
    // The maintenance worker can run while a test is driving the platform provider.
    private val account = InstrumentationRegistry.getInstrumentation().context.packageName
    private val books = TimetableCalendar(account)

    private fun entries(ctx: Context, column: String = CalendarContract.Events.TITLE): List<String> {
        val calendars = mutableListOf<Long>()
        ctx.contentResolver.query(CalendarContract.Calendars.CONTENT_URI, arrayOf("_id"),
            "account_name = ? AND account_type = ?", arrayOf(account, CalendarContract.ACCOUNT_TYPE_LOCAL), null)!!
            .use { while (it.moveToNext()) calendars.add(it.getLong(0)) }
        return calendars.flatMap { id ->
            ctx.contentResolver.query(CalendarContract.Events.CONTENT_URI, arrayOf(column),
                "calendar_id = ?", arrayOf(id.toString()), null)!!.use { cursor ->
                buildList { while (cursor.moveToNext()) add(cursor.getString(0)) }
            }
        }
    }

    @Test fun aVerifiedMoveReplacesJustOneCalendarSitting() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(BuildConfig.DEBUG && Build.HARDWARE == "ranchu" && TimetableCalendar.permitted(ctx))
        assertNotEquals(BuildConfig.APPLICATION_ID, account)
        assertTrue(entries(ctx).isEmpty())
        val repo = AcademicRepository.bundled(ctx)
        val term = repo.term()
        val periods = repo.periods()
        val seats = repo.allExams().mapNotNull { it.seat() }.groupBy { it.code }.values.filter { group ->
            group.map { Triple(it.date, it.start, it.end) }.distinct().size == 1 &&
                group.distinctBy { it.campus to it.location }.size == group.size
        }.maxBy { it.size }
        val fresh = seats.first()
        val stale = fresh.copy(date = LocalDate.parse(fresh.date).minusDays(1).toString())
        val original = Plan(exams = ExamPlan("2026-12-15T10:00:00Z", listOf(stale)))
        val pending = repo.project(original).exams.single()
        val check = requireNotNull(pending.review)
        assertEquals(fresh.original, check.sameRoom)
        assertEquals(seats.size, check.count)
        assertEquals(1, check.sessions.size)
        val kept = review(term.term, original, pending, stale.original)
        assertNull(repo.project(kept).exams.single().review)
        val selected = review(term.term, original, pending, check.sameRoom)
        val confirmed = repo.project(selected).exams.single()
        assertEquals(stale.original, selected.exams!!.rows.single().original)
        assertEquals(fresh, confirmed.seat())
        assertNull(confirmed.review)
        val undone = review(term.term, selected, confirmed, null)
        assertEquals(pending, repo.project(undone).exams.single())
        val prefs = PersonalSettings(calendar = true, calendarExams = true, owner = "")
        suspend fun replace(plan: Plan, exam: cn.studev.data.Exam) {
            val facts = PhoneFacts(emptyList(), null, term.term, plan, setOf(ScheduleSource.Exams))
            val scope = CalendarScope(prefs, facts)
            val line = CampusLine(term, periods, emptyList(), emptyList(), listOf(exam), emptyMap(), null, guide = repo.guide)
            val event = line.on(LocalDate.parse(exam.date)).single()
            books.sync(ctx, listOf(scope.identify(event)), facts, scope, prefs)
            assertEquals(listOf(event.startsAt.toEpochMilli().toString()), entries(ctx, CalendarContract.Events.DTSTART))
            assertEquals(exam.review != null, entries(ctx).single().contains("待核对"))
            val alert = ReminderTimes.plans(line.lessonsAndExams(), 15, event.startsAt.minusSeconds(3600)).single()
            assertEquals(event.startsAt, alert.start)
            assertEquals(exam.review != null, alert.title.contains("待核对"))
        }
        try {
            replace(original, pending)
            replace(selected, confirmed)
            replace(undone, pending)
        } finally {
            val facts = PhoneFacts(emptyList(), null, term.term, Plan(), emptySet())
            books.sync(ctx, emptyList(), facts, CalendarScope(prefs, facts), prefs.copy(calendar = false, calendarExams = false))
        }
    }

    @Test fun taskCalendarNeedsNoSchoolDataAndSeparatesThePlanFromTheMidnightDeadline() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(BuildConfig.DEBUG && Build.HARDWARE == "ranchu" && TimetableCalendar.permitted(ctx))
        assertNotEquals(BuildConfig.APPLICATION_ID, account)
        assertTrue(entries(ctx).isEmpty())
        val settings = PersonalSettings(calendarTasks = true, owner = "")
        val idea = TaskSuggestion("lab:source", "实验报告", "操作系统", "2026-12-20")
        val saved = idea.toTask("mine")
        val date = LocalDate.parse("2026-12-31")
        val task = saved.copy(date = date.toString(), start = 1435, remind = listOf(0),
            due = TaskDeadline(date.plusDays(1).toString(), 0, listOf(0, 15)))
        val midnight = date.plusDays(1).atStartOfDay(CampusDay.zone).toInstant()
        fun starts() = entries(ctx, CalendarContract.Events.DTSTART).map(String::toLong).sorted()
        fun alarms() = entries(ctx, CalendarContract.Events._ID).flatMap { id ->
            ctx.contentResolver.query(CalendarContract.Reminders.CONTENT_URI, arrayOf(CalendarContract.Reminders.MINUTES),
                "event_id=?", arrayOf(id), null)!!.use { cursor -> buildList { while (cursor.moveToNext()) add(cursor.getInt(0)) } }
        }.sorted()
        try {
            books.syncTasks(ctx, settings, listOf(saved))
            assertTrue(entries(ctx).isEmpty())
            val records = listOf(task, task.copy(id = "sub", parent = task.id), task.copy(id = "done", done = "1"),
                task.copy(id = "deleted", deleted = true))
            repeat(2) {
                books.syncTasks(ctx, settings, records)
                assertEquals(listOf("实验报告", "截止 · 实验报告").sorted(), entries(ctx).sorted())
                assertEquals(listOf(midnight.minusSeconds(300).toEpochMilli(), midnight.toEpochMilli()), starts())
                assertEquals(listOf(0, 0, 15), alarms())
            }
            books.syncTasks(ctx, settings, listOf(task.copy(due = task.due!!.copy(time = 10, remind = listOf(0)))))
            assertEquals(listOf(midnight.minusSeconds(300).toEpochMilli(), midnight.plusSeconds(600).toEpochMilli()), starts())
            assertEquals(listOf(0, 0), alarms())
            books.syncTasks(ctx, settings, listOf(task.copy(done = "2")))
            assertTrue(entries(ctx).isEmpty())
        } finally {
            books.syncTasks(ctx, settings.copy(calendarTasks = false), emptyList())
        }
    }

    @Test fun lostFeedRespectsExplicitChoicesAndSemesterWithoutErasingOtherSittings() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(BuildConfig.DEBUG && Build.HARDWARE == "ranchu" && TimetableCalendar.permitted(ctx))
        assertNotEquals(BuildConfig.APPLICATION_ID, account)
        assertTrue(entries(ctx).isEmpty())
        val repo = AcademicRepository.bundled(ctx)
        val term = repo.term()
        val klass = "B240402"
        val prefs = PersonalSettings(klass = klass, calendar = true, calendarExams = true, owner = "")
        val lab = repo.labs(klass).first()
        val exams = repo.exams(klass).distinctBy(ExamAttendance::key).take(2)
        assertEquals(2, exams.size)
        val line = CampusLine(term, repo.periods(), emptyList(), listOf(lab), exams, emptyMap(), null, guide = repo.guide)
        val fresh = PhoneFacts(emptyList(), null, term.term, Plan(), emptySet())
        val scope = CalendarScope(prefs, fresh)
        val rows = line.lessonsAndExams().map(scope::identify)
        val experiment = rows.single { it.kind == "lab" }
        val gap = setOf(ScheduleSource.Labs, ScheduleSource.Exams)
        val offline = PhoneFacts(emptyList(), null, term.term, Plan(), gap)
        val choice = ExamAttendance.scope(term.term, klass) to mapOf(ExamAttendance.key(exams.first()) to false)
        val filtered = prefs.copy(examAttendance = mapOf(choice), labs = LabChoices(skip = listOf(lab.id)))
        try {
            books.sync(ctx, rows, fresh, scope, prefs)
            assertEquals(3, entries(ctx).size)
            val retained = CalendarScope(filtered, offline)
            assertEquals(listOf(exams.last()), rows.filter { retained.keep(it.id) }.map { it.exam })
            for (labs in listOf(LabChoices(drop = listOf(Labs.courseKey(lab))), LabChoices(off = listOf(Labs.sheet(lab))))) {
                assertFalse(CalendarScope(prefs.copy(labs = labs), offline).keep(experiment.id))
            }
            val guest = prefs.copy(labs = LabChoices(classes = listOf("B240401")))
            val borrowed = CalendarScope(guest, fresh).identify(line.lessonsAndExams().single { it.kind == "lab" }
                .copy(lab = lab.copy(classes = guest.labs.classes)))
            assertTrue(CalendarScope(guest, offline).keep(borrowed.id))
            assertFalse(CalendarScope(prefs, offline).keep(borrowed.id))
            books.sync(ctx, emptyList(), offline, retained, filtered)
            assertEquals(1, entries(ctx).size)
            assertEquals(listOf(rows.single { it.exam == exams.last() }.id), entries(ctx, CalendarContract.Events._SYNC_ID))
            val other = repo.calendar().first { it.schedule != null && it.schedule.teaching != term.term }
            val next = PhoneFacts(emptyList(), null, other.schedule!!.teaching, Plan(), gap)
            books.sync(ctx, emptyList(), next, CalendarScope(filtered, next), filtered)
            assertTrue(entries(ctx).isEmpty())
        } finally {
            books.sync(ctx, emptyList(), fresh, scope, prefs.copy(calendar = false, calendarExams = false))
        }
    }

    @Test fun unavailableFeedPreservesOnlyItsOwnCalendarEntries() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(BuildConfig.DEBUG && Build.HARDWARE == "ranchu" && TimetableCalendar.permitted(ctx))
        assertNotEquals(BuildConfig.APPLICATION_ID, account)
        assertTrue(entries(ctx).isEmpty())
        val repo = AcademicRepository.bundled(ctx)
        val day = LocalDate.parse(repo.term().weeks.first().start)
        fun entry(kind: String) = LineEvent(kind, kind, day, kind, kind, 480, 525, null, emptyList())
        val settings = PersonalSettings(klass = "B240402", calendar = true, calendarExams = true, owner = "")
        suspend fun write(rows: List<LineEvent>, gaps: Set<ScheduleSource> = emptySet(), prefs: PersonalSettings = settings, plan: Plan = Plan()) {
            val facts = PhoneFacts(emptyList(), null, repo.release.teaching, plan, gaps)
            val scope = CalendarScope(prefs, facts)
            books.sync(ctx, rows.map(scope::identify), facts, scope, prefs)
        }
        try {
            val all = listOf(entry("class"), entry("lab"), entry("exam"))
            write(all)
            assertEquals(3, entries(ctx).size)
            val missing = setOf(ScheduleSource.Labs, ScheduleSource.Exams)
            write(emptyList(), missing)
            val seen = entries(ctx)
            assertEquals(2, seen.size)
            assertTrue(seen.any { it.endsWith("lab") } && seen.any { it.endsWith("exam") })
            write(listOf(entry("class")), missing)
            assertEquals(3, entries(ctx).size)
            write(all)
            assertEquals(3, entries(ctx).size)
            write(emptyList())
            assertTrue(entries(ctx).isEmpty())
            write(all)
            val seat = Seat("", "自行考试", "", "", "2026-12-18", "08:00", "10:00")
            val plan = manual(repo.release.teaching, Plan(), seat = seat)
            val own = repo.project(plan).exams.single()
            val extra = entry("exam").copy(id = own.id, date = LocalDate.parse(own.date), name = own.course.name, exam = own)
            write(listOf(extra), missing, plan = plan)
            assertEquals(3, entries(ctx).size)
            assertTrue(entries(ctx).any { it.endsWith(seat.name) })
            write(emptyList(), missing, plan = cn.studev.timetable.personal.attend(plan, listOf(own), mapOf(own.id to false)))
            assertEquals(2, entries(ctx).size)
            assertTrue(entries(ctx).none { it.endsWith(seat.name) })
            write(listOf(extra), missing, plan = plan)
            assertEquals(3, entries(ctx).size)
            write(emptyList(), missing, plan = manual(repo.release.teaching, plan, 0))
            assertEquals(seen.sorted(), entries(ctx).sorted())
            write(emptyList(), missing, settings.copy(klass = "B240401"))
            assertTrue(entries(ctx).isEmpty())
        } finally {
            write(emptyList(), prefs = settings.copy(calendar = false, calendarExams = false))
        }
    }
}
