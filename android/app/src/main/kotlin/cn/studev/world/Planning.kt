package cn.studev.world

import java.time.LocalDate

data class SlotRequest(val from: LocalDate, val to: LocalDate, val minutes: Int, val earliest: Int = 480, val latest: Int = 1320, val exclude: String? = null, val due: TaskDeadline? = null)
data class TimeSlot(val date: LocalDate, val start: Int, val end: Int, val clashes: List<String>, val penalty: Int)

/** Only attended events enter the planner. Choosing a slot remains a separate user action. */
object Planning {
    fun available(line: CampusLine, request: SlotRequest, now: Moment, limit: Int = 12): List<TimeSlot> {
        val days = minOf(60, CampusLine.daysBetween(request.from, request.to) + 1)
        if (days < 1 || request.minutes !in 1..840 || limit !in 1..12) return emptyList()
        fun offset(date: LocalDate) = CampusLine.daysBetween(request.from, date).coerceIn(-1, days)
        val today = offset(now.date)
        val due = request.due?.let { offset(LocalDate.parse(it.date)) } ?: days
        val events = (maxOf(0, today)..minOf(due, days - 1)).flatMap { day ->
            line.on(request.from.plusDays(day.toLong())).filter { it.id != request.exclude && it.task?.done == null }
        }
        val words = intArrayOf(days, request.minutes, request.earliest, request.latest,
            today * 1440 + now.min, due * 1440 + (request.due?.time ?: 1440), limit, events.size)
            .copyOf(maxOf(8 + 4 * events.size, 1 + limit * (4 + events.size)))
        events.forEachIndexed { i, event ->
            words[8 + i * 4] = offset(event.date)
            words[9 + i * 4] = event.start
            words[10 + i * 4] = event.end
            words[11 + i * 4] = when (event.avoid) { "must" -> 2; "allow" -> 0; else -> 1 }
        }
        require(core.studev_slots(words, words.size) == 1)
        var index = 1
        return List(words[0]) {
            val date = request.from.plusDays(words[index++].toLong())
            val start = words[index++]
            val penalty = words[index++]
            val clashes = List(words[index++]) { events[words[index++]].id }.sorted()
            TimeSlot(date, start, start + request.minutes, clashes, penalty)
        }
    }
}
