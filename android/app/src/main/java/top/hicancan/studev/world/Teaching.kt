package top.hicancan.studev.world

import java.time.LocalDate
import top.hicancan.studev.data.*

private fun epoch(text: String) = LocalDate.parse(text).toEpochDay().toInt()
private fun MutableList<Int>.calendar(weeks: List<TeachingWeek>) {
    add(weeks.size)
    for (w in weeks) { add(w.week); add(epoch(w.start)); add(epoch(w.end)) }
}

class TeachingCalendar(weeks: List<TeachingWeek>) {
    private val first = weeks.firstOrNull()?.let { epoch(it.start) } ?: 0
    private val days = weeks.lastOrNull()?.let { last ->
        val size = epoch(last.end) - first + 1
        require(size in 1..366)
        val table = buildList { add(first); calendar(weeks); repeat(size) { add(0) } }.toIntArray()
        check(core.studev_calendar(table, table.size) == 1)
        table.copyOfRange(table.size - size, table.size)
    } ?: intArrayOf()

    fun week(date: LocalDate) = days.getOrNull(date.toEpochDay().toInt() - first)?.takeIf { it > 0 }
}

data class LessonDate(val week: Int, val date: LocalDate?, val status: Int)
data class Lesson(val meeting: TeachingMeeting, val start: Int, val end: Int, val dates: List<LessonDate>)

/** Expand regular lessons once per timetable. Other dated activities use their explicit dates. */
fun lessons(term: TeachingTerm, rows: List<TeachingMeeting>, holidays: Set<LocalDate> = emptySet(),
            periods: List<TeachingPeriod> = emptyList(), end: (String) -> Pair<String, Int>? = { null }): List<Lesson> {
    val words = buildList {
        calendar(term.weeks)
        add(holidays.size)
        for (day in holidays) add(day.toEpochDay().toInt())
        add(periods.size)
        for (p in periods) { add(p.period); add(clock(p.start)); add(clock(p.end)) }
        for (m in rows) {
            val bound = end(m.teaching_class.id)
            add(m.weekday); add(m.periods.first()); add(m.periods.last())
            add(bound?.let { epoch(it.first) } ?: Int.MAX_VALUE); add(bound?.second ?: 0)
            add(m.weeks.size)
            for (week in m.weeks) { add(week); add(0) }
        }
    }.toIntArray()
    check(core.studev_lessons(words, words.size) == 1)
    var offset = 3 + term.weeks.size * 3 + holidays.size + periods.size * 3
    return rows.map { meeting ->
        val start = words[offset + 1]
        val stop = words[offset + 2]
        offset += 6
        Lesson(meeting, start, stop, meeting.weeks.map { week ->
            val day = words[offset++]
            val status = words[offset++]
            LessonDate(week, if (status == 0) null else LocalDate.ofEpochDay(day.toLong()), status)
        })
    }
}
