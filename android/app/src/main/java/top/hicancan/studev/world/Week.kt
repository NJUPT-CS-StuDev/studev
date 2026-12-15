package top.hicancan.studev.world

import top.hicancan.studev.data.TeachingPeriod

class WeekFrame(events: List<LineEvent>, days: Int, wide: Boolean) {
    private val data = intArrayOf(if (wide) 1 else 0, days, events.minOfOrNull { it.start } ?: 1440, events.maxOfOrNull { it.end } ?: 0)
    init { check(core.studev_week_frame(data, data.size) == 1) }
    val columns = data[0]
    val bounds = data[1] to data[2]
}

class WeekAxis(periods: List<TeachingPeriod>) {
    private val data = IntArray(1441)
    init {
        data[0] = periods.size
        periods.forEachIndexed { i, p ->
            data[1 + 2 * i] = clock(p.start)
            data[2 + 2 * i] = clock(p.end)
        }
        check(core.studev_week_axis(data, data.size) == 1)
    }
    operator fun get(minute: Int) = data[minute].toFloat() / data.last()
}
