package top.hicancan.studev.world

import top.hicancan.studev.data.*

data class TimedOccupant(val occupant: RoomOccupant, val start: Int, val end: Int)
data class RoomState(val tier: String, val busy: Boolean, val until: Int, val minutes: Int, val occupants: List<TimedOccupant>, val current: TimedOccupant?)
class RoomReader(periods: List<TeachingPeriod>) {
    private val bell = periods.flatMap { listOf(it.period, clock(it.start), clock(it.end)) }
    private var cached: RoomDay? = null
    private var minute = -1
    private var states = emptyMap<String, RoomState>()

    @Synchronized fun at(day: RoomDay?, id: String, min: Int): RoomState {
        if (day !== cached || min != minute || states.isEmpty()) {
            states = prepare(day, min)
            minute = min
            cached = day
        }
        return states[id] ?: states.getValue("")
    }

    private fun prepare(day: RoomDay?, min: Int): Map<String, RoomState> {
        val free = mutableMapOf<String, Int>()
        day?.free?.forEach { (period, ids) ->
            val bit = 1 shl period.toInt()
            ids.forEach { free[it] = (free[it] ?: 0) or bit }
        }
        val rows = (setOf("") + day?.occupied.orEmpty().keys + free.keys).associateWith { id ->
            day?.occupied?.get(id).orEmpty().sortedBy { it.periods.first() }
        }
        val words = IntArray(2 + bell.size + rows.size * 6 + rows.values.sumOf { it.size } * 2)
        words[0] = min
        words[1] = bell.size / 3
        var pos = 2
        for (word in bell) words[pos++] = word
        for ((id, uses) in rows) {
            words[pos++] = when { day == null -> -2; day.free == null -> -1; else -> free[id] ?: 0 }
            words[pos++] = uses.size
            pos += 4
            for (use in uses) { words[pos++] = use.periods.first(); words[pos++] = use.periods.last() }
        }
        check(core.studev_rooms(words, words.size) == 1)
        pos = 2 + bell.size
        return rows.mapValues { (_, uses) ->
            pos += 2
            val tier = tiers[words[pos++]]
            val until = words[pos++]
            val minutes = words[pos++]
            val current = words[pos++]
            val occupants = uses.map { TimedOccupant(it, words[pos++], words[pos++]) }
            RoomState(tier, tier == "busy", until, minutes, occupants, occupants.getOrNull(current))
        }
    }
    companion object {
        private val tiers = listOf("other", "long", "mid", "short", "busy")
        private val kinds = listOf("多媒体", "非多媒体", "翻转课堂")
        fun classroom(room: Room) = room.listed && room.kinds.any { kind -> kinds.any(kind::contains) }
    }
}
