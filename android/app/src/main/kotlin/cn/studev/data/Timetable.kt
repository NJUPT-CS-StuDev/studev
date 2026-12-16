package cn.studev.data

import cn.studev.me.PersonalSettings
import cn.studev.timetable.CatalogCourse
import cn.studev.timetable.personal.Plan
import cn.studev.timetable.personal.PlanStore
import cn.studev.timetable.personal.Selection
import cn.studev.timetable.personal.selectedCourses
import cn.studev.timetable.personal.project
import cn.studev.world.*
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** Only a successful observation can establish that an arrangement is absent. */
enum class ScheduleSource { Classes, Courses, Added, Saved, Exams, Labs, Calendar, Runs, Rooms, CourseLinks, ExamLinks }

fun Set<ScheduleSource>.unread(plan: Plan): String? = buildList {
    if (ScheduleSource.Courses in this@unread && plan.courses == null) add("课表")
    if (ScheduleSource.Exams in this@unread && plan.exams?.at == null) add("考试")
    if (ScheduleSource.Labs in this@unread) add("实验")
}.let { gaps ->
    when {
        gaps.isNotEmpty() -> gaps.joinToString("、") + cn.studev.design.ScheduleCopy.unread
        ScheduleSource.Added in this -> cn.studev.design.ScheduleCopy.missingCourse
        ScheduleSource.Saved in this -> cn.studev.design.ScheduleCopy.savedCourse
        else -> null
    }
}

class ScheduleReads {
    private val failures = ConcurrentHashMap.newKeySet<ScheduleSource>()
    val missing get() = failures.toSet()

    suspend fun <T> read(source: ScheduleSource, fetch: suspend () -> T): T? {
        return try { fetch() }
        catch (_: IOException) { failures.add(source); null }
        catch (_: IllegalArgumentException) { failures.add(source); null }
    }
}

internal data class Enrollment(val selected: Selection, val catalog: List<CatalogCourse>, val labs: List<Lab>,
    val missing: Set<ScheduleSource>)

internal suspend fun AcademicRepository.enrollment(settings: PersonalSettings, term: TeachingTerm,
    catalog: List<CatalogCourse> = emptyList()): Enrollment = coroutineScope {
    val local = PlanStore(context, term.term).read()
    check(local.owner == settings.owner)
    val reads = ScheduleReads()
    val groups = async {
        if (catalog.isNotEmpty() || settings.timetableEdits(term.term).added.isEmpty()) catalog
        else reads.read(ScheduleSource.Added) { this@enrollment.catalog() }.orEmpty()
    }
    // A saved class code can still select exams even if the class directory has disappeared.
    val klass = settings.klass
    val reference = async { klass?.let { reads.read(ScheduleSource.Exams) { exams(it) } }.orEmpty() }
    val published = async { klass?.let { reads.read(ScheduleSource.Courses) { schedule(it) } }.orEmpty() }
    val labs = async { personalLabs(klass, settings.labs, reads) }
    val rows = project(local.plan, reads, if (local.plan.exams?.added.isNullOrEmpty()) emptyList() else reference.await())
    val facts = published.await()
    val active = groups.await()
    val picks = selectedCourses(context, local.owner, term.term, settings.timetableEdits(term.term).added, active)
    val selected = Selection(local, rows, facts, if (local.plan.courses == null) facts else rows.meetings,
        reference = reference.await()).edit(settings, term, picks.groups)
    Enrollment(selected, active, labs.await(), picks.gaps(reads.missing))
}

internal suspend fun AcademicRepository.personalLabs(id: String?, choices: LabChoices, reads: ScheduleReads): List<Lab> {
    val own = id?.let { reads.read(ScheduleSource.Labs) { labs(it) } }.orEmpty()
    val extra = if (choices.classes.isEmpty()) emptyList() else reads.read(ScheduleSource.Labs) { allLabs() }.orEmpty()
    return Labs.combine(own, choices.classes, extra)
}

/** The widget and the system calendar use exactly the same enrollment as the open app. */
internal data class DeviceTimetable(val line: CampusLine, val plan: Plan, val calendar: List<CalendarTerm>, val rule: MorningRun?,
    val missing: Set<ScheduleSource>)

internal suspend fun AcademicRepository.timetable(settings: PersonalSettings, tasks: List<cn.studev.world.Task> = emptyList()): DeviceTimetable {
    val reads = ScheduleReads()
    val calendar = reads.read(ScheduleSource.Calendar) { calendar() }.orEmpty()
    val today = forSemester(calendar.semesterOn(CampusDay.now().toLocalDate()))
    val term = today.term()
    val periods = today.periods()
    val grade = CampusLine.grade(reads.read(ScheduleSource.Classes) { today.classes() }?.find { it.id == settings.klass }?.grade, term)
    val own = today.enrollment(settings, term)
    val notice = reads.read(ScheduleSource.Runs) { runs() }?.get(term.term)
    val rule = cn.studev.world.runRule(term, calendar, notice, settings.runs[term.term]?.window)
    val line = own.selected.line(settings, term, periods, own.labs, CampusLine.holidays(calendar), rule, grade, tasks, today.guide)
    return DeviceTimetable(line, own.selected.plan, calendar, rule, reads.missing + own.missing)
}
