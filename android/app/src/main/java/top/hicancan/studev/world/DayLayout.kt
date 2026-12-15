package top.hicancan.studev.world

/** Indices returned by the business core point into one day's original event list. */
internal class DayLayout(private val events: List<LineEvent>, order: List<String> = CampusLine.LAYER_ORDER, selected: LineEvent? = null) {
    private val offset = 2 + order.size
    private val words = IntArray(offset + 7 * events.size)
    init {
        if (events.isNotEmpty()) {
            val ids = events.map { it.id }.sorted()
            words[0] = order.size
            words[1] = if (selected == null) -1 else events.indexOfFirst { it.id == selected.id }
            order.forEachIndexed { i, kind -> words[2 + i] = CampusLine.LAYER_ORDER.indexOf(kind) }
            events.forEachIndexed { i, e ->
                val p = offset + i * 7
                words[p] = CampusLine.LAYER_ORDER.indexOf(e.kind)
                words[p + 1] = e.start
                words[p + 2] = e.end
                words[p + 3] = (e.layer shr 32).toInt()
                words[p + 4] = e.layer.toInt()
                words[p + 5] = ids.indexOf(e.id)
            }
            require(core.studev_layers(words, words.size) == 1)
        }
    }
    private fun value(index: Int, field: Int) = words[offset + 7 * index + field]
    private fun item(index: Int, field: Int) = events[value(index, field)]
    val time get() = List(words[0]) { item(it, 0) }
    val overlaps get() = time.filterIndexed { i, _ -> value(i, 6) != 0 }
    val layers get() = List(words[0]) { Layer(item(it, 1), value(it, 2)) }
    val clusters: List<Cluster> get() = buildList {
        var i = 0
        while (i < words[0]) {
            val front = item(i, 4)
            val end = value(i, 5)
            val group = mutableListOf<LineEvent>()
            while (i < words[0] && item(i, 4) === front) group += item(i++, 3)
            add(Cluster(front, group, group.first().start, end))
        }
    }
}
