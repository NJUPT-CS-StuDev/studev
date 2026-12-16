package cn.studev.map

import cn.studev.data.Place
import cn.studev.data.roomDisplayName
import cn.studev.navigation.Endpoint

/** Public routing identifies the road access; the requested room remains the indoor destination. */
object Routing {
    fun accessId(place: Place) = (place.routing as Endpoint.Target).id
    fun access(place: Place, places: Map<String, Place>) = places.getValue(accessId(place))
    /** The building a place lies in; a room may route to its own door yet still belongs to one. */
    fun building(place: Place, places: Map<String, Place>) =
        generateSequence(place) { it.parent?.let(places::get) }.firstOrNull { it.kind == "building" } ?: access(place, places)
    const val SAME_PLACE = "起点和终点相同"
    data class PositionOnly(val building: String?, val steps: List<String>, val canWalk: Boolean = false) {
        val scope get() = if (building == null) "same-place" else "within-building"
    }

    /** A building chosen as the start means its entrance. A floor or an unmapped
     * room cannot locate the person at that entrance. Bicycles stay outdoors. */
    fun positionOnly(from: Place, to: Place, mode: String, places: Map<String, Place>): PositionOnly? {
        val home = building(to, places)
        if (home.kind != "building") return if (from.id == to.id) PositionOnly(null, listOf(SAME_PLACE)) else null
        if (building(from, places).id != home.id) return null
        val preciseStart = from.kind == "building" || (from.kind != "floor" && access(from, places).kind != "building")
        val canWalk = from.id != to.id && preciseStart && access(to, places).kind != "building"
        if (mode == "walk" && canWalk) return null
        return PositionOnly(name(home, places), listOf("起点：${location(from, places)}", "目的地：${location(to, places)}"), canWalk)
    }
    /** Whether a place lies inside a building, to be walked to from its entrance when a route stops short of it. */
    fun inBuilding(place: Place, places: Map<String, Place>) = building(place, places).let { it.kind == "building" && it.id != place.id }
    fun name(place: Place, places: Map<String, Place>) = when (place.kind) { "room" -> roomDisplayName(place.id, places)!!; "floor" -> "${building(place, places).displayName(places)} ${floor(place)} 层"; else -> place.displayName(places) }
    fun floor(place: Place) = place.floor ?: place.id.substringAfterLast('/').takeIf { place.kind == "floor" }
    fun location(place: Place, places: Map<String, Place>) = (floor(place)?.takeUnless { place.kind == "floor" }?.let { "$it 层 · " } ?: "") + name(place, places)
    fun inside(place: Place, places: Map<String, Place>) = "进入${name(building(place, places), places)}后，前往${location(place, places)}"
    fun duration(seconds: Double) = if (seconds < 60) "不到 1 分钟" else "${kotlin.math.ceil(seconds / 60).toInt()} 分钟"
}
