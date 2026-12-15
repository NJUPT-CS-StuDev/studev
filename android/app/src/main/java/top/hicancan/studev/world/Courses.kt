package top.hicancan.studev.world

import kotlinx.serialization.Serializable
import top.hicancan.studev.data.Course
import top.hicancan.studev.data.Lab
import top.hicancan.studev.data.TeachingGroup
import top.hicancan.studev.data.TeachingMeeting
import top.hicancan.studev.data.Teacher
import java.util.Locale

/**
 * A course of one's own, the same as web/campus/world/courses.ts: an elective, a lab the sheets miss, a
 * practical that takes the week. It becomes ordinary meetings, so everything a timetable does works on it unchanged.
 */
@Serializable data class CustomCourse(
    val id: String,
    val name: String,
    /** The weekdays it meets, 1 for Monday. */
    val days: List<Int>,
    val periods: List<Int>,
    val weeks: List<Int>,
    val room: String? = null,
    val teacher: String? = null,
)

object Courses {
    // Exactly ECMAScript \s, rather than the JVM's different whitespace set.
    private const val whitespaceClass = "[\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"
    private val whitespace = Regex("$whitespaceClass+")
    private val trimWhitespace = Regex("^$whitespaceClass+|$whitespaceClass+$")
    fun identity(code: String?, name: String): String = code?.replace(trimWhitespace, "")?.uppercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: name.replace(whitespace, " ").trim(' ')
    fun identity(meeting: TeachingMeeting): String = identity(meeting.course.code, meeting.course.name)
    fun identity(lab: Lab): String = identity(lab.course.code, lab.course.name)
    /**
     * A lab belongs to a lesson's course when the two carry the same course code, or the same name: the lab sheet often
     * gives a lab its own code (Linux 编程 labs are B0301371S, its lessons JS113701S), never a different name.
     */
    fun sameCourse(lab: Lab, meeting: TeachingMeeting) = sameCourse(lab.course.code, lab.course.name, meeting)
    fun sameCourse(code: String?, name: String, meeting: TeachingMeeting) = identity(code, name) == identity(meeting) ||
        Names.course(name).lowercase(Locale.ROOT) == Names.course(meeting.course.name).lowercase(Locale.ROOT)
    /** The course a lab's (or an exam's) colour, links and name follow: that of the lesson it belongs to, or its own. */
    fun linked(lab: Lab, meetings: List<TeachingMeeting>) = linked(lab.course.code, lab.course.name, meetings)
    fun linked(code: String?, name: String, meetings: List<TeachingMeeting>) = meetings.firstOrNull { sameCourse(code, name, it) }?.let(::identity) ?: identity(code, name)

    /** A course of one's own as the meetings a timetable draws, one for each of its days. */
    fun meetings(course: CustomCourse): List<TeachingMeeting> = course.days.map { day ->
        TeachingMeeting(
            id = "custom:${course.id}:$day",
            course = Course(null, course.name, null, null, null, null, null, null, null),
            teachers = course.teacher?.let { listOf(Teacher(it, it, null, null, course.weeks)) }.orEmpty(),
            teaching_class = TeachingGroup("custom:${course.id}"),
            campus = null, room = course.room, location = course.room, weekday = day, periods = course.periods, weeks = course.weeks,
            method = null, classes = emptyList(), kind = "event", subtype = "meeting",
        )
    }
    fun isCustom(teachingClass: String) = teachingClass.startsWith("custom:")

    /** Personal labels never rewrite public course facts or pass through bracket stripping. */
    fun personalName(code: String?, name: String, meetings: List<TeachingMeeting>, names: Map<String, String>): String? =
        names[linked(code, name, meetings)]

    /** A timeline as its person names things: every lesson, lab and exam under the name they gave its course. */
    fun named(line: CampusLine, names: Map<String, String>, preferences: Map<String, EventPreference> = line.preferences): CampusLine = CampusLine(
        line.term, line.periods, line.meetings, line.labs, line.exams, line.holidays, line.run, line.tasks, preferences, names, line.courseMeetings,
    )

    /** "1-16", "1-8,10,12-14", "单1-15", "双 2-16": the weeks written; null when the text is not weeks. */
    fun parseWeeks(text: String, last: Int): List<Int>? {
        val parity = when { Regex("^\\s*单").containsMatchIn(text) -> 1; Regex("^\\s*双").containsMatchIn(text) -> 0; else -> null }
        val body = text.replace(Regex("^\\s*[单双]\\s*"), "").replace("周", "")
        val weeks = sortedSetOf<Int>()
        for (part in body.split(Regex("[,，、\\s]+")).filter { it.isNotEmpty() }) {
            val match = Regex("^(\\d{1,2})(?:[-~–](\\d{1,2}))?$").find(part) ?: return null
            val from = match.groupValues[1].toInt()
            val to = match.groupValues[2].ifEmpty { match.groupValues[1] }.toInt()
            if (from < 1 || to < from || to > last) return null
            for (week in from..to) if (parity == null || week % 2 == parity) weeks += week
        }
        return weeks.toList().ifEmpty { null }
    }
}
