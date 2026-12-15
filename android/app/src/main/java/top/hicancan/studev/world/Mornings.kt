package top.hicancan.studev.world

import java.time.LocalDate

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
    val tally get() = RunTally(words[0], words[1], words[2], words[3], rule.bonus.firstOrNull { it[0] > words[2] + words[1] })
    val available get() = selected(8)
    val proposal get() = selected(32).map { it.toString() }
}
