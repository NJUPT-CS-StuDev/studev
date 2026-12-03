package top.hicancan.studev.map

import android.graphics.PointF
import kotlinx.serialization.json.*
import top.hicancan.studev.app.Tokens
import top.hicancan.studev.navigation.PlannerState
import top.hicancan.studev.navigation.RouteVertex
import top.hicancan.studev.navigation.TripPhase
import kotlin.math.hypot

// Outdoor points use the terrain under the line; indoor points already use the campus vertical datum.
internal fun RouteVertex.anchor() = MapAnchor(position, heightM.takeIf { level != 0 })

internal fun CampusMapController.routes(state: PlannerState, density: Float, fit: Boolean) {
    val routes = if (state.open) state.routes else emptyList()
    val snapshot = listOf(routes, state.selected, state.originName, state.destinationName)
    if (routeSnapshot != snapshot) {
        routeSnapshot = snapshot
        routeVertices = routes.map { it.path }
        routeEndpoints = state.route?.takeIf { state.open }?.let { route ->
            listOf(route.path.first() to (if (state.origin == null) "起点" else state.originName),
                route.path.last() to state.destinationName)
        }.orEmpty()
        val json = buildJsonObject {
            put("routes", buildJsonArray { routeVertices.forEach { route -> add(buildJsonArray { route.forEach { at ->
                add(mapJson.encodeToJsonElement(RouteVertex.serializer(), at))
            } }) } })
            put("chosen", if (routes.isEmpty()) 0 else state.selected)
            put("style", buildJsonObject {
                put("day", buildJsonObject {
                    put("line", hexColor(Tokens.Color.Light.route)); put("casing", hexColor(Tokens.Color.Light.routeCasing))
                    put("alternative", hexColor(Tokens.Color.Light.routeAlternative))
                })
                put("night", buildJsonObject {
                    put("line", hexColor(Tokens.Color.Dark.route)); put("casing", hexColor(Tokens.Color.Dark.routeCasing))
                    put("alternative", hexColor(Tokens.Color.Dark.routeAlternative))
                })
                put("widths", buildJsonObject {
                    fun width(px: Int) = buildJsonArray { add(JsonPrimitive(px)); add(JsonPrimitive(px)) }
                    put("line",width(6)); put("casing",width(10)); put("alternative",width(6))
                })
            })
        }.toString()
        update { it.setRoutes(json) }
    }
    if (fit && routes.isNotEmpty() && !state.active) {
        stopFollow()
        val points = routeVertices.flatten().map { it.position }.distinct()
        fun padding(measured: Int, fallback: Double) = if (measured > 0) measured / density.toDouble() else fallback
        if (points.size==1) move(points.single(),18.0,0.0,0.0,Insets())
        else if (points.isNotEmpty()) {
            move(bearing = 0.0, pitch = 0.0, padding = Insets())
            fit(Box2(points.minOf { it[0] }, points.minOf { it[1] }, points.maxOf { it[0] }, points.maxOf { it[1] }),
                Insets(padding(plannerTop,260.0),36.0,padding(plannerBottom,300.0),36.0),0.0,0.0,null,21.0)
        }
    }
}

internal fun CampusMapController.routeAt(at: PointF, radius: Float): Int? {
    fun distance(p: ScreenAnchor, q: ScreenAnchor): Float {
        val x = q.x - p.x; val y = q.y - p.y
        val t = if (x*x+y*y == 0f) 0f else (((at.x-p.x)*x + (at.y-p.y)*y)/(x*x+y*y)).coerceIn(0f,1f)
        return hypot(p.x + t*x - at.x, p.y + t*y - at.y)
    }
    return routeVertices.mapIndexedNotNull { i, points ->
        val best = points.indices.minOfOrNull { j ->
            val p = projected["route/$i/$j"] ?: return@minOfOrNull Float.POSITIVE_INFINITY
            val q = projected["route/$i/${j+1}"] ?: p
            distance(p,q)
        }
        best?.takeIf { it <= radius }?.let { i to it }
    }.minByOrNull { it.second }?.first
}

internal fun CampusMapController.navigationPosition(state: PlannerState, density: Float) {
    val fix = state.fix ?: return
    val at = state.trip.update?.takeUnless { it.off_route }?.matched_position ?: fix.position
    if (state.trip.phase == TripPhase.Arrived) move(at.take(2),18.0,0.0,0.0,Insets(top=80.0,bottom=320.0))
    else if (navigationFollowing && state.active) move(at.take(2),18.5,fix.heading ?: pose.bearing,50.0,
        Insets(top = 140.0,bottom = 190.0), if (fix.speed < .8) 250.0 else 850.0)
}
