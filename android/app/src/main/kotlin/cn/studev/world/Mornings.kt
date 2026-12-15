package cn.studev.world

import java.time.LocalDate

import cn.studev.data.TeachingTerm
import kotlinx.serialization.Serializable

@Serializable
data class RunWindow(val start: String, val end: String, val required: Int, val time: List<String>)

fun MorningRun.window() = RunWindow(start, end, required, time)

fun runBounds(term: TeachingTerm, calendar: List<CalendarTerm>): Pair<String, String> {
    val first = term.weeks.first().start
    val school = calendar.firstOrNull { it.start == first }
    return first to (school?.end ?: term.weeks.last().end)
}

fun runRule(term: TeachingTerm, calendar: List<CalendarTerm>, notice: MorningRun?, saved: RunWindow?): MorningRun {
    val (start, end) = runBounds(term, calendar)
    fun day(date: String) = LocalDate.parse(date).toEpochDay().toInt()
    fun fields(w: RunWindow?) = w?.let {
        runCatching { intArrayOf(day(it.start), day(it.end), it.required, clock(it.time[0]), clock(it.time[1])) }.getOrNull()
    } ?: IntArray(5)
    val words = intArrayOf(day(start), day(end), *fields(notice?.window()), *fields(saved))
    require(core.studev_run_window(words, words.size) == 1)
    if (words[5] == 1 && notice != null) return notice
    return MorningRun(words[2], LocalDate.ofEpochDay(words[0].toLong()).toString(), LocalDate.ofEpochDay(words[1].toLong()).toString(),
        listOf(hm(words[3]), hm(words[4])), source = "")
}

internal class Mornings(private val rule: MorningRun, days: List<String>, adjust: Int, now: Moment,
                       holidays: Map<LocalDate, String> = emptyMap(), early: ((LocalDate) -> Boolean)? = null) {
    private val first = LocalDate.parse(rule.start)
    private val count = CampusLine.daysBetween(first, LocalDate.parse(rule.end)) + 1
    private val words: IntArray
    init {
        require(count in 1..366)
        words = IntArray(7 + count)
        val chosen = days.toSet()
        intArrayOf(first.toEpochDay().toInt(), clock(rule.time[0]), clock(rule.time[1]),
            now.date.toEpochDay().toInt(), now.min, rule.required, adjust).copyInto(words)
        for (i in 0 until count) {
            val day = first.plusDays(i.toLong())
            words[7 + i] = (if (day.toString() in chosen) 1 else 0) or (if (day in holidays) 2 else 0) or
                (if (early?.invoke(day) == true) 4 else 0)
        }
        require(core.studev_mornings(words, words.size) == 1)
    }
    private fun selected(flag: Int) = (0 until count).filter { (words[7 + it] and flag) != 0 }.map { first.plusDays(it.toLong()) }
    val tally get() = RunTally(words[0], words[1], words[2], words[3], rule.bonus.firstOrNull { it[0] > words[2] + words[1] }, listOf(words[4], words[5], words[6], words[3]))
    val available get() = selected(8)
    val proposal get() = selected(32).map { it.toString() }
}
