package cn.studev.timetable.personal

import java.time.LocalDate
import cn.studev.world.*
import kotlinx.serialization.Serializable
import cn.studev.data.*
import cn.studev.me.PersonalSettings
import cn.studev.timetable.CourseCatalog
import cn.studev.timetable.CatalogCourse
import cn.studev.timetable.ExamAttendance

@Serializable data class Seat(val code: String, val name: String, val campus: String, val location: String,
    val date: String, val start: String, val end: String, val confirmation: ExamConfirmation? = null) {
    val original get() = ExamPlaceTime(date, start, end, campus, location)
    val current get() = confirmation?.slot ?: original
    fun effective(): Seat = confirmation?.slot?.let { Seat(code, name, it.campus, it.location, it.date, it.start, it.end) } ?: this
}
@Serializable data class ExamConfirmation(val at: String, val revision: String, val slot: ExamPlaceTime)
@Serializable data class Lesson(val name: String, val campus: String, val location: String, val teacher: String,
    val weekday: Int, val periods: List<Int>, val weeks: List<Int>)
@Serializable data class CoursesFile(val at: String, val rows: List<Lesson>)
@Serializable data class ExamPlan(val at: String? = null, val rows: List<Seat>, val added: List<Seat> = emptyList(), val skip: List<String> = emptyList()) {
    val seats get() = rows + added
}
@Serializable data class ImportChange(val kind: String, val before: Int? = null, val after: Int? = null, val hidden: Boolean, val recheck: Boolean)
@Serializable data class ImportDraft(val next: Plan, val changes: List<ImportChange>)
@Serializable data class End(val date: String, val period: Int, val name: String)
@Serializable data class Plan(val courses: CoursesFile? = null, val exams: ExamPlan? = null, val last: Map<String, End> = emptyMap()) {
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
    val exams: List<Exam> = emptyList(), val matched: List<String> = emptyList(), val checked: String? = null,
    val covered: List<String> = emptyList(), val unavailable: Boolean = false)

@Serializable data class ExamLink(val group: String, val exam: String, val basis: String)
@Serializable data class Suggestion(val name: String, val code: String, val campus: String, val basis: String,
    val sessions: Int, val options: List<Seat>)
@Serializable data class Related(val links: List<ExamLink>, val suggestions: List<Suggestion>)

fun Exam.seat(): Seat? { return Seat(course.code ?: return null, course.name, campus ?: return null, location, date, start, end) }
fun Exam.label() = "${course.name} · $date $start–$end · ${Exams.writtenPlace(campus, location)}"
fun Seat.label() = current.let { "$name · ${it.date} ${it.start}–${it.end} · ${Exams.writtenPlace(it.campus, it.location)}" }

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
    val meetings: List<TeachingMeeting> = emptyList(), val reference: List<Exam> = emptyList(), val picked: List<CatalogCourse> = emptyList()) {
    fun line(settings: PersonalSettings, term: TeachingTerm, periods: List<TeachingPeriod>, labs: List<Lab>,
        holidays: Map<LocalDate, String>, rule: MorningRun?, grade: Int?, tasks: List<cn.studev.world.Task>) =
        Courses.named(CampusLine(term, periods, meetings, Labs.attending(labs, settings.labs),
            attending(settings, term.term), holidays, settings.runPlan(term.term, rule, grade), tasks,
            courseMeetings = (base + uncut).distinctBy { it.id }), settings.timetableEdits(term.term).names, settings.events)

    val plan get() = local.plan
    val candidates get() = when {
        plan.exams == null -> reference
        plan.exams?.at != null -> rows.exams
        else -> rows.exams + reference.filterNot { it.id in rows.covered || it.id in rows.matched }
    }
    private fun choices(settings: PersonalSettings, term: String?) = settings.examChoices(term, settings.klass) +
        plan.exams?.skip.orEmpty().associateWith { false }
    fun attending(settings: PersonalSettings, term: String?) = ExamAttendance.select(candidates, choices(settings, term))
    fun skipped(settings: PersonalSettings, term: String?) = ExamAttendance.skipped(candidates, choices(settings, term))
    /** Build from published records. Never reuse an imported meeting, exam, skip, or end marker. */
    fun forAssistant(settings: PersonalSettings, term: TeachingTerm, catalog: List<CatalogCourse>) =
        Selection(local = LocalPlan(owner = local.owner), published = published, base = published, reference = reference).edit(settings, term, catalog)

    fun edit(settings: PersonalSettings, term: TeachingTerm, catalog: List<CatalogCourse>): Selection {
        val chosen = CourseCatalog.effectiveMeetings(base, catalog, settings.timetableEdits(term.term))
        return copy(uncut = chosen, meetings = finish(term, chosen, plan.last), picked = catalog)
    }
}
