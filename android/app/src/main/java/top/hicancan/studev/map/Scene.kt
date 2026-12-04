package top.hicancan.studev.map

import android.animation.ValueAnimator
import android.view.animation.DecelerateInterpolator
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import top.hicancan.studev.app.Tokens
import top.hicancan.studev.world.Moment
import java.time.LocalDate
import kotlin.math.*

@Serializable data class ModelRoom(val id: String, val geometry: JsonObject)
@Serializable data class ModelCore(val kind: String, val geometry: JsonObject)
@Serializable data class ModelFloor(val level: Int, val plate: JsonObject, val cores: List<ModelCore>, val rooms: List<ModelRoom>)
@Serializable data class ModelBuilding(val id: String, val levels: Int, val height: Double, val geometry: JsonObject)
@Serializable data class ModelContext(val height: Double, val geometry: JsonObject)
@Serializable data class CampusModel(val buildings: List<ModelBuilding>, val context: List<ModelContext>, val floors: Map<String, ModelFloor>)

/**
 * Where the campus is, read from its own footprints rather than written down, as src/campus/map/model/frame.ts reads it:
 * the box around every building and the buildings around it, a little wider, and its middle, which the sun is reckoned
 * for for.
 */
data class CampusFrame(val west: Double, val south: Double, val east: Double, val north: Double) {
    val longitude get() = (west + east) / 2
    val latitude get() = (south + north) / 2
    companion object {
        /** How far past its outermost footprints the frame reaches, in degrees: the same published envelope. */
        private const val MARGIN = .002
        fun of(model: CampusModel): CampusFrame {
            var west = Double.POSITIVE_INFINITY; var south = Double.POSITIVE_INFINITY; var east = Double.NEGATIVE_INFINITY; var north = Double.NEGATIVE_INFINITY
            for (geometry in model.buildings.map { it.geometry } + model.context.map { it.geometry }) for (polygon in polygons(geometry)) for (point in polygon.first()) {
                west = min(west, point[0]); east = max(east, point[0]); south = min(south, point[1]); north = max(north, point[1])
            }
            check(west.isFinite()) { "the campus model has no footprints" }
            return CampusFrame(west - MARGIN, south - MARGIN, east + MARGIN, north + MARGIN)
        }
    }
}

private typealias Ring = List<DoubleArray>
private fun polygons(geometry: JsonObject): List<List<Ring>> {
    fun ring(value: JsonElement): Ring = value.jsonArray.map { doubleArrayOf(it.jsonArray[0].jsonPrimitive.double, it.jsonArray[1].jsonPrimitive.double) }
    val coordinates = geometry.getValue("coordinates").jsonArray
    return if (geometry.getValue("type").jsonPrimitive.content == "Polygon") listOf(coordinates.map(::ring)) else coordinates.map { polygon -> polygon.jsonArray.map(::ring) }
}

data class Box2(val west: Double, val south: Double, val east: Double, val north: Double) { val centre get() = doubleArrayOf((west + east) / 2, (south + north) / 2) }
fun boundsOf(geometry: JsonObject): Box2 {
    val points = polygons(geometry).flatten().flatten()
    return Box2(points.minOf { it[0] }, points.minOf { it[1] }, points.maxOf { it[0] }, points.maxOf { it[1] })
}
private fun principalBearing(geometry: JsonObject): Double {
    val ring = polygons(geometry).first().first()
    // East and north at the footprint's own latitude, so a degree east weighs what a metre does there.
    val cosine = cos(ring[0][1] * PI / 180)
    var best = 0.0; var angle = 0.0
    for (i in 0 until ring.size - 1) {
        val dx = (ring[i + 1][0] - ring[i][0]) * cosine; val dy = ring[i + 1][1] - ring[i][1]
        if (dx * dx + dy * dy > best) { best = dx * dx + dy * dy; angle = atan2(dx, dy) * 180 / PI }
    }
    var bearing = angle - 90
    while (bearing > 90) bearing -= 180
    while (bearing < -90) bearing += 180
    return bearing
}
object Sun {
    /** Altitude and azimuth over the campus, in degrees. Same formula as the web's sun.ts. */
    fun at(date: LocalDate, minutes: Int, longitude: Double, latitudeDegrees: Double): Pair<Double, Double> {
        val radian = PI / 180; val latitude = latitudeDegrees * radian
        val n = date.dayOfYear.toDouble()
        val declination = 23.44 * sin(2 * PI * (284 + n) / 365) * radian
        val b = 2 * PI * (n - 81) / 364
        val equation = 9.87 * sin(2 * b) - 7.53 * cos(b) - 1.5 * sin(b)
        val hour = ((minutes + 4 * (longitude - 120) + equation) / 4 - 180) * radian
        val altitude = asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hour))
        val azimuth = atan2(-sin(hour) * cos(declination), cos(latitude) * sin(declination) - sin(latitude) * cos(declination) * cos(hour))
        return altitude / radian to (azimuth / radian + 360) % 360
    }
}
internal fun hexColor(color: Color) = "#%06X".format(color.toArgb() and 0xffffff)

data class RoomPaint(val id: String, val tier: String, val label: String, val named: Boolean)

/** The existing floor choreography and room paints drive native solid geometry. */
internal class Scene(private val map: CampusMapController, val model: CampusModel) {
    val buildings = model.buildings.associateBy { it.id }
    private val frame = CampusFrame.of(model)
    var night by mutableFloatStateOf(0f); private set
    var openBuilding by mutableStateOf<String?>(null); private set
    var openFloor by mutableStateOf<Int?>(null); private set
    var flatten by mutableFloatStateOf(1f); private set
    private var level = 0.0
    private var paints = emptyList<RoomPaint>()
    private var animator: ValueAnimator? = null

    fun hasFloors(id: String) = model.floors.keys.any { it.startsWith("$id/") }
    fun floorsOf(id: String) = model.floors.filterKeys { it.startsWith("$id/") }.values.map { it.level }.sorted()
    fun roomsOf(id: String, floor: Int) = model.floors["$id/$floor"]?.rooms.orEmpty()
    fun coresOf(id: String, floor: Int) = model.floors["$id/$floor"]?.cores.orEmpty()
    fun centreOf(id: String) = buildings[id]?.let { boundsOf(it.geometry).centre }
    fun destroy() { animator?.cancel() }

    fun moment(at: Moment, appearance: String) {
        val (altitude, azimuth) = Sun.at(at.date, at.min, frame.longitude, frame.latitude)
        val previous = night > .55f
        night = if (appearance == "dark") 1f else if (appearance == "light") 0f
            else ((8 - altitude) / 13).toFloat().coerceIn(0f,1f)
        map.update { it.setSun(altitude, azimuth) }
        if (previous != (night > .55f) && openBuilding != null) paintRooms(paints)
    }

    fun lights(ids: List<String>) { map.update { it.setRoomLights(ids) } }

    private fun paintLevel(lift: Float, lid: Float) {
        val base = level.toFloat().coerceAtLeast(0f)
        map.update { it.setFloorView(lift, lid, base) }
    }

    private fun fold(value: Float, opened: Boolean) {
        flatten = value
        map.update { it.setBuildingView(value, if (opened) 1f else 0f) }
    }

    private fun animate(ms: Long, frame: (Float) -> Unit) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = ms; interpolator = DecelerateInterpolator(1.5f)
            addUpdateListener { frame(it.animatedValue as Float) }; start()
        }
    }

    fun enter(id: String, floor: Int, paints: List<RoomPaint>, padding: IntArray,
        tilt: Double, focus: List<JsonObject>, instant: Boolean, density: Float, fitCamera: Boolean = true) {
        val shape = buildings[id] ?: return
        val same = openBuilding == id
        openBuilding = id; openFloor = floor
        val target = ((floor - 1) * shape.height / shape.levels).coerceAtLeast(0.0)
        paintRooms(paints)
        when {
            instant -> { animator?.cancel(); level = target; paintLevel(0f, 0f); fold(.14f, true) }
            same -> { val start = level; animate(380) { level = start + (target - start) * it; paintLevel(0f, 0f) } }
            else -> {
                level = target; paintLevel(0f, 1f)
                val start = flatten
                animate(780) { paintLevel(it, 1 - it); fold(start + (.14f - start) * it, true) }
            }
        }
        if (!fitCamera) return
        val boxes = focus.ifEmpty { listOf(shape.geometry) }.map(::boundsOf)
        map.fit(Box2(boxes.minOf { it.west }, boxes.minOf { it.south }, boxes.maxOf { it.east }, boxes.maxOf { it.north }),
            Insets(padding[1] / density.toDouble(), padding[2] / density.toDouble(),
                padding[3] / density.toDouble(), padding[0] / density.toDouble()),
            principalBearing(shape.geometry), tilt.coerceIn(0.0,44.0), 18.1, 19.1, if (instant) 0.0 else 1050.0)
    }

    fun paintRooms(paints: List<RoomPaint>) {
        this.paints = paints
        val building = openBuilding ?: return
        val floor = openFloor ?: return
        val shape = buildings[building] ?: return
        val data = model.floors["$building/$floor"] ?: return
        val dark = night > .55f
        val palette = if (dark) Tokens.Scene.Room.Night.let {
            mapOf("long" to it.long, "mid" to it.mid, "short" to it.short, "busy" to it.busy, "other" to it.other, "picked" to it.picked)
        } else Tokens.Scene.Room.Day.let {
            mapOf("long" to it.long, "mid" to it.mid, "short" to it.short, "busy" to it.busy, "other" to it.other, "picked" to it.picked)
        }
        val byId = paints.associateBy { it.id }
        val angles = buildJsonObject {
            put("building", building); put("level", floor); put("plate", data.plate); put("shell", shape.geometry)
            put("heightM", shape.height); put("levels", shape.levels)
            put("modelColor", hexColor(if (dark) Tokens.Scene.Night.model else Tokens.Scene.Day.model))
            put("slabColor", hexColor(if (dark) Tokens.Scene.Night.slab else Tokens.Scene.Day.slab))
            put("coreColor", "#E3E5E8")
            put("rooms", buildJsonArray { for (row in data.rooms) add(buildJsonObject {
                put("id", row.id); put("geometry", row.geometry); put("color", hexColor(palette.getValue(byId[row.id]?.tier ?: "other")))
            }) })
            put("cores", buildJsonArray { for (row in data.cores) add(buildJsonObject {
                put("kind", row.kind); put("geometry", row.geometry)
            }) })
        }.toString()
        map.update { it.setFloor(angles) }
    }

    fun exit() {
        if (openBuilding == null) return
        openBuilding = null; openFloor = null
        map.update { it.setFloor("null") }
        val start = flatten
        animate(520) { fold(start + (1 - start) * it, false) }
    }

    fun focus(at: DoubleArray, instant: Boolean) = map.move(at.toList(), max(map.pose.zoom,17.4),
        duration = if (instant) 0.0 else 900.0)
    private fun pitchLimit() = if (openBuilding != null) 44.0 else 85.0

    fun steer(turn: Double, lean: Double) = map.update { it.steer(turn, lean, pitchLimit(), 0.0) }
    fun nudge(by: Double, ms: Int) = map.update { it.steer(by, 0.0, pitchLimit(), ms.toDouble()) }

    fun square() {
        val pose = map.pose
        val upright = pose.pitch < 4 && abs(pose.bearing) < 1
        map.move(bearing = 0.0, pitch = if (upright) min(52.0,pitchLimit()) else 0.0, duration = 800.0)
    }
}
