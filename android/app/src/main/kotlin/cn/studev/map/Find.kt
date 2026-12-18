package cn.studev.map

import cn.studev.data.Place

import cn.studev.world.core

object Find {
    private fun ranked(places: Collection<Place>, said: String): List<Pair<Place, Int>> {
        val words = ArrayList<Int>()
        words.add(said.length)
        said.forEach { words.add(it.code) }
        val offsets = places.map { place ->
            val row = (listOf(place.id, place.kind, place.category.orEmpty()) + place.names).joinToString("\u0000")
            val offset = words.size
            words.add(row.length)
            words.add(place.tier ?: 3)
            row.forEach { words.add(it.code) }
            offset
        }
        val scores = words.toIntArray()
        check(core.studev_place_scores(scores, scores.size) == 1) { "地图地点数据不完整。" }
        return places.mapIndexed { i, place -> place to scores[offsets[i]] }.filter { it.second > 0 }
            .sortedWith(compareByDescending<Pair<Place, Int>> { it.second }.thenBy { it.first.id })
    }

    /** The places that answer to a name, best first. */
    fun places(places: Collection<Place>, query: String, limit: Int = 8): List<Place> = ranked(places, query).take(limit).map { it.first }

    /** The one place meant by a name or an id, or why it cannot be told. */
    fun meant(places: Collection<Place>, byId: Map<String, Place>, said: String): Place {
        byId[said.trim()]?.let { return it }
        val all = ranked(places, said)
        val top = all.firstOrNull() ?: error("地图里找不到“$said”。")
        val rivals = all.filter { it.second == top.second && it.first.names.firstOrNull() != top.first.names.firstOrNull() }
        if (top.second < 70 && rivals.isNotEmpty()) error("“$said”可能是：${(listOf(top) + rivals).take(4).joinToString("、") { it.first.names.firstOrNull().orEmpty() }}，说具体一点。")
        return top.first
    }

    /** Metres between two points, on the sphere, as distance in web/campus/world/recommendations.ts. */
    fun metres(a: List<Double>, b: List<Double>): Double {
        val rad = Math.PI / 180
        val h = Math.sin((b[1] - a[1]) * rad / 2).let { it * it } + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2).let { it * it }
        return 6371008.8 * 2 * Math.asin(Math.sqrt(h.coerceIn(0.0, 1.0)))
    }

    /** The places of a kind (a category, or a group of them) around one place, nearest first, with how far each is. */
    fun around(places: Collection<Place>, byId: Map<String, Place>, near: Place, what: String, limit: Int = 8): List<Pair<Place, Long>> {
        val from = near.centre ?: near.parent?.let(byId::get)?.centre ?: error("地图上没有“${near.names.firstOrNull() ?: near.id}”的位置。")
        return places.filter { it.id != near.id && (it.kind == "place" || it.kind == "building") && (it.category == what || it.group == what) && it.centre != null }
            .map { it to Math.round(metres(from, it.centre!!)) }
            .sortedWith(compareBy<Pair<Place, Long>> { it.second }.thenBy { it.first.id }).take(limit)
    }
}
