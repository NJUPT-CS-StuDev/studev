package cn.studev.data

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.me.PersonalSettings
import cn.studev.me.TimetableEdits
import cn.studev.timetable.personal.*
import cn.studev.timetable.CatalogCourse
import cn.studev.timetable.ExamAttendance
import cn.studev.world.CalendarFile
import cn.studev.world.CustomCourse
import cn.studev.world.Exams
import cn.studev.world.Moment
import cn.studev.world.clock
import java.time.LocalDate
import java.io.File
import java.io.IOException
import java.net.URI
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TimetableSourcesTest {
    @Test fun campusSourcesTransportAndImportsAreIndependent() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val files = kotlin.io.path.createTempDirectory(base.cacheDir.toPath(), "timetable-").toFile()
        val ctx = object : ContextWrapper(base) {
            override fun getFilesDir(): File = files
            override fun getApplicationContext(): Context = this
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
                super.getSharedPreferences(if (name == "personal") files.name else name, mode)
        }
        val installed = AcademicRepository.bundled(base)
        val clock = installed.term()
        val term = clock.term
        val group = installed.classes().first { it.id == "B240402" }
        val courses = installed.schedule(group.id)
        val exams = installed.exams(group.id)
        val exam = exams.first { it.seat() != null }
        val examEnd = Moment(LocalDate.parse(exam.date), clock(exam.end))
        assertTrue(exam in Exams.agenda(exams, examEnd.copy(min = examEnd.min - 1)).upcoming)
        assertTrue(exam in Exams.agenda(exams, examEnd).ended)
        val classChoice = mapOf(ExamAttendance.key(exam) to false)
        val longer = exam.copy(end = "23:59")
        val renamed = exam.copy(id = "new-id")
        val (attending, skipped) = ExamAttendance.partition(listOf(longer, renamed), classChoice)
        assertEquals(listOf(renamed), skipped)
        assertEquals(listOf(longer), attending)
        val m = courses.first { it.course.code == exam.course.code && it.teachers.isNotEmpty() }
        val lesson = Lesson(m.course.name, m.campus.orEmpty(), m.location.orEmpty(),
            m.teachers.joinToString("、") { it.name }, m.weekday, m.periods, m.weeks)
        val resources = mapOf(
            "teaching/$term/term.json" to dataJson.encodeToString(clock),
            "teaching/$term/periods.json" to dataJson.encodeToString(installed.periods()),
            "teaching/$term/classes.json" to dataJson.encodeToString(listOf(group)),
            "teaching/$term/classes/${group.id}.json" to dataJson.encodeToString(ClassSchedule(group, courses)),
            "teaching/$term/meetings.json" to dataJson.encodeToString(courses),
            "exams/$term/index.json" to dataJson.encodeToString(installed.examIndex()),
            "exams/$term/classes/${group.id}.json" to dataJson.encodeToString(ClassExams(exams, emptyList())),
            "exams/$term/exams.json" to dataJson.encodeToString(exams),
            "calendar.json" to dataJson.encodeToString(CalendarFile(installed.calendar(), installed.guide, installed.help)),
            "morning-run.json" to dataJson.encodeToString(installed.runs())
        )
        val store = PlanStore(ctx, term)
        val settings = PersonalSettings(klass = group.id, owner = store.read().owner, timetable = mapOf(term to TimetableEdits(
            custom = listOf(CustomCourse("own", "自行安排", listOf(1), listOf(1, 2), listOf(1, 2))))))
        val stamp = "2026-12-15T10:00:00Z"
        try {
            val id = m.teaching_class.id
            val resolved = installed.project(Plan(courses = CoursesFile(stamp,listOf(lesson)))).resolved
            assertEquals(id, resolved.single().binding?.group)
            val start = java.time.LocalDate.parse(clock.weeks.single { it.week == m.weeks.first() }.start)
            val end = End(start.plusDays(m.weekday - 1L).toString(), m.periods.last(), m.course.name)
            val selected = courses.filter { it.teaching_class.id == id }
            val chosen = settings.copy(klass = null, timetable = mapOf(term to TimetableEdits(added = listOf(id))))
            val owner = requireNotNull(settings.owner)
            selectedCourses(ctx, owner, term, listOf(id), listOf(CatalogCourse(selected)))
            val clockOnly = AcademicRepository(ctx, installed.release.copy(version = "v5-clock", base = "/data/v5-clock"), installed.release) { address ->
                assertTrue("No timetable or roster was published", URI(address).path.endsWith("/term.json"))
                dataJson.encodeToString(clock.copy(observed_at = null)).encodeToByteArray()
            }
            val clockReads = ScheduleReads()
            assertNull(clockReads.read(ScheduleSource.CourseLinks) { clockOnly.classes() })
            assertNull(clockReads.read(ScheduleSource.CourseLinks) { clockOnly.meetings() })
            assertNull(clockReads.read(ScheduleSource.CourseLinks) { clockOnly.schedule(group.id) })
            val absent = AcademicRepository(ctx, installed.release.copy(version = "v5-absent", base = "/data/v5-absent"), installed.release) { address ->
                val path = URI(address).path.removePrefix("/data/v5-absent/")
                if (path.endsWith("meetings.json")) throw IOException(path)
                resources[path]?.encodeToByteArray() ?: throw IOException(path)
            }
            val retained = absent.timetable(chosen)
            assertTrue(ScheduleSource.Saved in retained.missing)
            assertEquals(selected.map { it.id }, retained.line.meetings.map { it.id })
            assertTrue(retained.line.lessonsAndExams().any { it.meeting?.teaching_class?.id == id })
            assertTrue(selectedCourses(ctx, "other", term, listOf(id), emptyList()).groups.isEmpty())
            assertTrue(selectedCourses(ctx, owner, "other", listOf(id), emptyList()).groups.isEmpty())
            val moved = m.copy(location = "新教室")
            selectedCourses(ctx, owner, term, listOf(id), listOf(CatalogCourse(listOf(moved))))
            assertEquals("新教室", absent.stored.timetable(chosen).line.meetings.single().location)
            assertTrue(absent.stored.timetable(chosen.copy(timetable = emptyMap())).line.meetings.isEmpty())
            assertTrue(absent.stored.timetable(chosen).line.meetings.isEmpty())
            val repeated = AcademicRepository(ctx, installed.release.copy(version = "v5-repeated", base = "/data/v5-repeated"), installed.release) { address ->
                val path = URI(address).path.removePrefix("/data/v5-repeated/")
                if (path == "exams/$term/exams.json") dataJson.encodeToString(listOf(exam.copy(copies = 2))).encodeToByteArray()
                else resources[path]?.encodeToByteArray() ?: throw IOException(path)
            }
            val ownExam = Plan(exams = ExamPlan(stamp, listOf(exam.seat()!!)))
            val check = repeated.project(ownExam).exams.single()
            assertEquals("ambiguous", check.review?.reason)
            assertEquals(1, check.review?.count)
            assertEquals(listOf(check), ExamAttendance.partition(listOf(check), classChoice).first)
            var broken = true
            val malformed = AcademicRepository(ctx, installed.release.copy(version = "v5-unreadable", base = "/data/v5-unreadable"), installed.release) { address ->
                val path = URI(address).path.removePrefix("/data/v5-unreadable/")
                if (broken && path.endsWith("classes/${group.id}.json")) "{}".encodeToByteArray()
                else resources[path]?.encodeToByteArray() ?: throw IOException(path)
            }
            val reads = ScheduleReads()
            assertNull(reads.read(ScheduleSource.Courses) { malformed.schedule(group.id) })
            assertNull(reads.read(ScheduleSource.Exams) { malformed.exams(group.id) })
            broken = false
            assertEquals(courses.size, malformed.schedule(group.id).size)
            assertEquals(exams.size, malformed.exams(group.id).size)
            for (mask in 0..7) {
                var teaching = mask and 1 == 0
                var testing = mask and 2 == 0
                val offline = mask and 4 != 0
                val origin = "/data/v5-matrix-$mask"
                val release = installed.release.copy(version = "v5-matrix-$mask", base = origin, labs = null)
                val online = AcademicRepository(ctx, release, installed.release) { address ->
                    val key = URI(address).path.removePrefix("$origin/")
                    if (!teaching && key.startsWith("teaching/") && !key.endsWith("/term.json") && !key.endsWith("/periods.json"))
                        throw IOException("catalogue missing")
                    if (!testing && key.startsWith("exams/")) throw IOException("exam feed missing")
                    resources[key]?.encodeToByteArray() ?: throw IOException(key)
                }
                online.term()
                online.periods()
                // The upstream may already have failed at the time the device was last online.
                if (offline) resources.keys.forEach { key -> try { online.bytes(key) } catch (_: IOException) { } }
                val repo = if (offline) online.stored else online
                for (personal in 0..3) {
                    val plan = Plan(
                        courses = if (personal and 1 != 0) CoursesFile(stamp, resolved) else null,
                        exams = if (personal and 2 != 0) ExamPlan(stamp, listOf(exam.seat()!!)) else null)
                    store.save(store.read(), plan)
                    val result = repo.timetable(settings)
                    val students = result.line
                    val where = "$mask/$personal"
                    assertEquals(where, plan, store.read().plan)
                    assertEquals(where, !teaching, ScheduleSource.Courses in result.missing)
                    assertEquals(where, !testing, ScheduleSource.Exams in result.missing)
                    assertEquals(where, 1, students.meetings.count { it.course.name == "自行安排" })
                    assertEquals(where, plan.courses != null || teaching, students.meetings.any { it.course.name == m.course.name })
                    assertEquals(where, when { plan.exams != null -> 1; testing -> exams.size; else -> 0 }, students.exams.size)
                    val events = students.lessonsAndExams()
                    assertTrue(where, events.any { it.name == "自行安排" })
                    if (plan.exams != null) assertTrue(where, events.any { it.exam?.seat() == exam.seat() })
                    val withoutClass = repo.timetable(settings.copy(klass = null)).line
                    assertEquals(where, if (plan.exams != null) 1 else 0, withoutClass.exams.size)
                    assertEquals(where, if (plan.courses != null) 2 else 1, withoutClass.meetings.size)
                    assertEquals(where, students.exams.map { it.id }, repo.stored.timetable(settings).line.exams.map { it.id })

                    if (plan.courses != null) {
                        val owned = withoutClass.meetings.single { it.id == m.id }
                        assertEquals(where, id, owned.teaching_class.id)
                        assertEquals(where, m.course.code, owned.course.code)
                        val edits = TimetableEdits(hidden = listOf(id))
                        assertTrue(where, repo.timetable(settings.copy(timetable = mapOf(term to edits))).line.meetings.isEmpty())
                        store.save(store.read(), plan.copy(last = mapOf(id to end)))
                        val ended = repo.stored.timetable(settings.copy(klass = null)).line
                        assertEquals(where, listOf(m.weeks.first()), ended.meetings.single { it.id == m.id }.weeks)
                        assertEquals(where, withoutClass.exams, ended.exams)
                        if (plan.exams != null) assertTrue(where,
                            related(ended.meetings, ended.exams).links.any { it.group == id && it.basis == "code" })
                        store.save(store.read(),plan)
                    }
                    val added = Seat("", "自行安排", "", "", "2026-12-18", "08:00", "10:00")
                    val combined = manual(term, plan, seat = added)
                    store.save(store.read(), combined)
                    val mixed = repo.stored.timetable(settings).line
                    assertEquals(where, students.exams.size + 1, mixed.exams.size)
                    val sitting = mixed.exams.single { it.course.name == added.name }
                    assertTrue(where, mixed.lessonsAndExams().any { it.exam?.id == sitting.id })
                    val link = related(mixed.meetings, mixed.exams).links.single { it.exam == sitting.id }
                    assertEquals(where, "name", link.basis)
                    assertEquals(where, withoutClass.exams.size + 1, repo.timetable(settings.copy(klass = null)).line.exams.size)
                    val hidden = cn.studev.timetable.personal.attend(combined, listOf(sitting), mapOf(sitting.id to false))
                    store.save(store.read(), hidden)
                    val reduced = repo.timetable(settings).line
                    assertEquals(where, students.exams.map { it.id }, reduced.exams.map { it.id })
                    assertFalse(where, reduced.lessonsAndExams().any { it.exam?.id == sitting.id })
                    val movedExam = manual(term, hidden, 0, added.copy(location = "A101"))
                    store.save(store.read(), movedExam)
                    val changed = repo.timetable(settings).line.exams.single { it.course.name == added.name }
                    assertNotEquals(where, sitting.id, changed.id)
                    assertEquals(where, "A101", changed.location)
                    val remaining = manual(term, movedExam, 0)
                    assertEquals(where, plan, remaining)
                    store.save(store.read(), remaining)
                }
                val saved = store.read()
                val before = repo.timetable(settings).line
                teaching = true
                testing = true
                val restored = online.timetable(settings)
                assertTrue(ScheduleSource.Courses !in restored.missing)
                assertTrue(ScheduleSource.Exams !in restored.missing)
                assertEquals(saved, store.read())
                assertEquals(before.exams.map { it.id }, restored.line.exams.map { it.id })
                assertEquals(2, restored.line.meetings.size)
                assertEquals(exam.seat(), restored.line.exams.single().seat())
                val reopened = online.stored.timetable(settings)
                assertEquals(restored.line.exams.map { it.id }, reopened.line.exams.map { it.id })
            }
        } finally {
            base.deleteSharedPreferences(files.name)
            files.deleteRecursively()
        }
    }
}
