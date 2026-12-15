package cn.studev.world

import java.time.LocalDate
import cn.studev.data.*

private fun epoch(text: String) = LocalDate.parse(text).toEpochDay().toInt()
private fun MutableList<Int>.calendar(weeks: List<TeachingWeek>) {
    add(weeks.size)
    for (w in weeks) { add(w.week); add(epoch(w.start)); add(epoch(w.end)) }
}

internal enum class DayPart { Out, Term, Break, Opening }
internal data class TermDay(val date: LocalDate, val part: DayPart)
internal data class TermRow(val number: Int, val label: String, val days: List<TermDay>)
internal data class TermGrid(val rows: List<TermRow>, val duration: Int, val opening: LocalDate?)

internal fun termGrid(term: TeachingTerm, calendar: CalendarTerm?, following: CalendarTerm?, run: Boolean): TermGrid {
    val pause = calendar?.pause?.takeUnless { run }
    val data = IntArray(4 + 55 * 8)
    data[0] = epoch(calendar?.start ?: term.weeks.first().start)
    data[1] = epoch(calendar?.end ?: term.weeks.last().end)
    if (pause != null) { data[2] = epoch(pause.start); data[3] = epoch(pause.end) }
    if (following != null) { data[4] = epoch(following.start); data[5] = epoch(following.end) }
    check(core.studev_term_grid(data, data.size) == 1)
    val rows = List(data[1]) { i ->
        val monday = LocalDate.ofEpochDay(data[0].toLong() + i * 7L)
        val at = 4 + i * 8
        val number = data[at]
        val label = when (number) { -1 -> requireNotNull(pause).name; -2 -> "开学"; 0 -> ""; else -> number.toString() }
        TermRow(number, label, List(7) { offset -> TermDay(monday.plusDays(offset.toLong()), DayPart.entries[data[at + offset + 1]]) })
    }
    return TermGrid(rows, data[2], data[3].takeIf { it != 0 }?.let { LocalDate.ofEpochDay(it.toLong()) })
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
