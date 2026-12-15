package top.hicancan.studev.world

import top.hicancan.studev.data.*

data class TimedOccupant(val occupant: RoomOccupant, val start: Int, val end: Int)
data class RoomState(val tier: String, val busy: Boolean, val until: Int, val minutes: Int, val occupants: List<TimedOccupant>, val current: TimedOccupant?)
class RoomReader(periods: List<TeachingPeriod>) {
    private val bell = periods.flatMap { listOf(it.period, clock(it.start), clock(it.end)) }
    private class Row(val offset: Int, val uses: List<RoomOccupant>) {
        private var occupants: List<TimedOccupant>? = null
        private var minute = -1
        private lateinit var state: RoomState

        fun read(words: IntArray): RoomState {
            if (minute != words[0] || !::state.isInitialized) {
                val people = occupants ?: uses.mapIndexed { i, use ->
                    TimedOccupant(use, words[offset + 4 + i * 2], words[offset + 5 + i * 2])
                }.also { occupants = it }
                val tier = tiers[words[offset]]
                state = RoomState(tier, tier == "busy", words[offset + 1], words[offset + 2], people, people.getOrNull(words[offset + 3]))
                minute = words[0]
            }
            return state
        }
    }

    private class Index(val day: RoomDay?, val input: IntArray, val rows: Map<String, Row>) {
        private var result = IntArray(0)
        fun at(id: String, minute: Int): RoomState {
            if (result.isEmpty() || result[0] != minute) {
                val words = input.copyOf()
                words[0] = minute
                check(core.studev_rooms(words, words.size) == 1)
                result = words
            }
            return (rows[id] ?: rows.getValue("")).read(result)
        }
    }

    private var index: Index? = null

    @Synchronized fun at(day: RoomDay?, id: String, min: Int): RoomState {
        val current = index?.takeIf { it.day === day } ?: prepare(day).also { index = it }
        return current.at(id, min)
    }

    private fun prepare(day: RoomDay?): Index {
        val free = mutableMapOf<String, Int>()
        day?.free?.forEach { (period, ids) ->
            val bit = 1 shl period.toInt()
            ids.forEach { free[it] = (free[it] ?: 0) or bit }
        }
        val rows = (setOf("") + day?.occupied.orEmpty().keys + free.keys).associateWith { id ->
            day?.occupied?.get(id).orEmpty().sortedBy { it.periods.first() }
        }
        val words = IntArray(2 + bell.size + rows.size * 6 + rows.values.sumOf { it.size } * 2)
        val table = mutableMapOf<String, Row>()
        words[1] = bell.size / 3
        var pos = 2
        for (word in bell) words[pos++] = word
        for ((id, uses) in rows) {
            words[pos++] = when { day == null -> -2; day.free == null -> -1; else -> free[id] ?: 0 }
            words[pos++] = uses.size
            table[id] = Row(pos, uses)
            pos += 4
            for (use in uses) { words[pos++] = use.periods.first(); words[pos++] = use.periods.last() }
        }
        return Index(day, words, table)
    }

    companion object {
        private val tiers = listOf("other", "long", "mid", "short", "busy")
        fun classroom(room: Room) = describe(room.id, room.listed, room.kinds)[1] == 1
        fun link(id: String?) = if (id.isNullOrEmpty()) 0 else describe(id, false, emptyList())[0]
        private fun describe(id: String, listed: Boolean, kinds: List<String>): IntArray {
            val text = id + kinds.joinToString("\u0000")
            val words = IntArray(2 + text.length)
            words[0] = if (listed) 1 else 0
            words[1] = id.length
            text.forEachIndexed { i, c -> words[i + 2] = c.code }
            check(core.studev_room_info(words, words.size) == 1)
            return words
        }
    }
}
