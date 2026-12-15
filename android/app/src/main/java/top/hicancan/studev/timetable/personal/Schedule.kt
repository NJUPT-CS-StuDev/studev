package top.hicancan.studev.timetable.personal

import java.time.LocalDate
import top.hicancan.studev.world.lessons
import kotlinx.serialization.Serializable
import top.hicancan.studev.data.*
import top.hicancan.studev.me.PersonalSettings
import top.hicancan.studev.timetable.CourseCatalog
import top.hicancan.studev.timetable.CatalogCourse
import top.hicancan.studev.timetable.ExamAttendance

@Serializable data class Seat(val code: String, val name: String, val campus: String, val location: String,
    val date: String, val start: String, val end: String)
@Serializable data class Lesson(val name: String, val campus: String, val location: String, val teacher: String,
    val weekday: Int, val periods: List<Int>, val weeks: List<Int>)
@Serializable data class CoursesFile(val at: String, val rows: List<Lesson>)
@Serializable data class ExamsFile(val at: String, val rows: List<Seat>, val added: List<Seat> = emptyList(), val skip: List<String> = emptyList())
@Serializable data class ImportChange(val kind: String, val before: Int? = null, val after: Int? = null, val hidden: Boolean, val recheck: Boolean)
@Serializable data class ImportDraft(val next: Plan, val changes: List<ImportChange>)
@Serializable data class End(val date: String, val period: Int, val name: String)
@Serializable data class Plan(val courses: CoursesFile? = null, val exams: ExamsFile? = null, val last: Map<String, End> = emptyMap()) {
    val imported get() = courses != null || exams != null
    val empty get() = !imported && last.isEmpty()
    fun attending(changes: Map<String, Boolean>): Plan {
        val current = exams ?: return this
        val skip = current.skip.toMutableSet()
        changes.forEach { (id, attends) -> if (attends) skip.remove(id) else skip.add(id) }
        return copy(exams = current.copy(skip = skip.toList()))
    }
}
@Serializable data class Projection(val meetings: List<TeachingMeeting> = emptyList(), val local: Int = 0,
    val exams: List<Exam> = emptyList(), val matched: List<String> = emptyList(), val checked: String? = null)

fun Exam.seat(): Seat? { return Seat(course.code ?: return null, course.name, campus ?: return null, location, date, start, end) }
fun Exam.label() = "${course.name} · $date $start–$end · ${campus.orEmpty()} $location"
fun Seat.label() = "$name · $date $start–$end · $campus $location"

fun finish(term: TeachingTerm, rows: List<TeachingMeeting>, last: Map<String, End>): List<TeachingMeeting> =
    if (last.isEmpty()) rows else lessons(term, rows) { key -> last[key]?.let { it.date to it.period } }.mapNotNull { lesson ->
        val weeks = lesson.dates.filter { it.status < 3 }.map { it.week }
        when {
            weeks.size == lesson.dates.size -> lesson.meeting
            weeks.isEmpty() -> null
            else -> lesson.meeting.copy(weeks = weeks)
        }
    }

fun affected(term: TeachingTerm, rows: List<TeachingMeeting>, holidays: Set<LocalDate>, id: String, end: End) =
    lessons(term, rows, holidays) { key -> if (key == id) end.date to end.period else null }.flatMap { lesson ->
        lesson.dates.filter { it.status == 3 }.map { "${it.date} 第 ${lesson.meeting.periods.joinToString("–")} 节" }
    }.sorted()

/** A single selection feeds the screen, exported calendar, widget and reminders. */
data class Selection(val local: LocalPlan = LocalPlan(), val rows: Projection = Projection(),
    val published: List<TeachingMeeting> = emptyList(), val base: List<TeachingMeeting> = emptyList(), val uncut: List<TeachingMeeting> = emptyList(),
    val meetings: List<TeachingMeeting> = emptyList(), val reference: List<Exam> = emptyList()) {
    val plan get() = local.plan
    val candidates get() = if (plan.exams == null) reference else rows.exams
    private fun choices(settings: PersonalSettings, term: String?) = plan.exams?.skip?.associateWith { false }
        ?: settings.examChoices(term, settings.klass)
    fun attending(settings: PersonalSettings, term: String?) = ExamAttendance.select(candidates, choices(settings, term))
    fun skipped(settings: PersonalSettings, term: String?) = ExamAttendance.skipped(candidates, choices(settings, term))
    /** Build from published records. Never reuse an imported meeting, exam, skip, or end marker. */
    fun forAssistant(settings: PersonalSettings, term: TeachingTerm, catalog: List<CatalogCourse>) =
        Selection(local = LocalPlan(owner = local.owner), published = published, base = published, reference = reference).edit(settings, term, catalog)

    fun edit(settings: PersonalSettings, term: TeachingTerm, catalog: List<CatalogCourse>): Selection {
        val chosen = CourseCatalog.effectiveMeetings(base, catalog, settings.timetableEdits(term.term))
        return copy(uncut = chosen, meetings = finish(term, chosen, plan.last))
    }
}
