package top.hicancan.studev.timetable

import kotlinx.serialization.Serializable
import top.hicancan.studev.data.TeachingMeeting

/** A lesson off its week, as web/campus/timetable/model/weekPattern.ts offWeekLessons gives it. */
@Serializable data class OffWeekLesson(val id: String, val day: Int, val periods: List<Int>, val course: String, val room: String, val label: String)
object WeekPattern {
    private fun alternating(weeks: List<Int>): String? = if (weeks.size >= 2 && weeks.all { it % 2 == weeks.first() % 2 }) {
        if (weeks.first() % 2 == 1) "单周" else "双周"
    } else null
    /** A lesson within its run of weeks that does not meet this week: it keeps its place, greyed. */
    private fun offThisWeek(meeting: TeachingMeeting, week: Int) = week !in meeting.weeks && week in meeting.weeks.min()..meeting.weeks.max()
    /**
     * The lessons of a week that do not meet that week, within their run of weeks: a hint of what is usually there,
     * greyed in place. One that would overlap an earlier one is left out; the view leaves out any that would overlap
     * something on that week, and the lesson in front names it in its sheet.
     */
    fun offWeekLessons(meetings: List<TeachingMeeting>, week: Int): List<OffWeekLesson> {
        val kept = mutableListOf<TeachingMeeting>()
        meetings.filter { offThisWeek(it, week) }
            .sortedWith(compareBy<TeachingMeeting> { it.weekday }.thenBy { it.periods.first() }.thenBy { it.periods.last() }.thenBy { it.id })
            .forEach { meeting -> if (kept.none { it.weekday == meeting.weekday && it.periods.first() <= meeting.periods.last() && meeting.periods.first() <= it.periods.last() }) kept += meeting }
        return kept.map { meeting ->
            OffWeekLesson(meeting.id, meeting.weekday, meeting.periods, meeting.course.name, meeting.room?.let(top.hicancan.studev.world.Names::room).orEmpty(),
                listOfNotNull(alternating(meeting.weeks), "本周不上课").joinToString(" · "))
        }
    }
}
