package top.hicancan.studev.navigation

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import top.hicancan.studev.data.Place
import top.hicancan.studev.data.WAYFIND_FORMAT

@Serializable
sealed class Endpoint {
    @Serializable @SerialName("position") data class Position(val position: List<Double>, val level: Int = 0) : Endpoint()
    @Serializable @SerialName("target") data class Target(val id: String) : Endpoint()
}
@Serializable
data class RouteRequest(
    val origin: Endpoint, val destination: Endpoint, val mode: String = "walk",
    val avoid_steps: Boolean = false, val max_snap_distance_m: Double = 100.0, val alternatives: Int = 3,
)
@Serializable data class RouteResponse(val routes: List<CampusRoute>)
@Serializable data class RouteVertex(val position: List<Double>, val level: Int, val heightM: Double, val building: String? = null)
@Serializable data class RouteSegment(
    val geometry_start: Int, val geometry_end: Int, val distance_m: Double,
    val duration_s: Double, val edge: Int?, val name: String?, val steps: Boolean,
    val kind: String, val from_level: Int, val to_level: Int, val mode: String? = null,
)
@Serializable data class RouteModeChange(
    val geometry_index: Int, val offset_m: Double, val from: String, val to: String,
    val building: String? = null, val walk_to_entrance_m: Double,
)
@Serializable data class Landmark(val name: String, val at: List<Double>, val relation: String)
@Serializable data class GuidanceChoice(
    val reference: String, val kind: String, val ordinal: Int, val count: Int, val forward: Boolean,
    val backward: Boolean = false, val turn_back: Boolean = false, val shared_mouth: Boolean = false,
)
@Serializable data class GuidanceAnchor(
    val position: List<Double>, val level: Int, val bearing_before: Double, val bearing_after: Double,
)
@Serializable data class ManeuverAction(
    val kind: String, val modifier: String, val offset_m: Double,
    val way_name: String? = null, val landmark: Landmark? = null,
    val choice: GuidanceChoice? = null, val anchor: GuidanceAnchor? = null,
)
@Serializable data class Maneuver(
    val type: String, val modifier: String, val position: List<Double>,
    val bearing_before: Double, val bearing_after: Double, val offset_m: Double,
    val distance_to_next_m: Double, val way_name: String?, val target_id: String? = null,
    val landmark: Landmark? = null, val leads_to_arrival: Boolean = false,
    val following_actions: List<ManeuverAction> = emptyList(), val instruction: String,
    val from_level: Int? = null, val to_level: Int? = null, val room: Boolean = false,
    val target_label: String? = null, val walk_to_entrance_m: Double? = null,
    val choice: GuidanceChoice? = null, val guidance_level: Int? = null,
)
@Serializable internal data class CampusRouteView(
    val mode: String, val geometry: List<List<Double>>, val geometry_offsets_m: List<Double>,
    val distance_m: Double, val duration_s: Double, val segments: List<RouteSegment>, val maneuvers: List<Maneuver>,
    val via: String, val path: List<RouteVertex>, val mode_change: RouteModeChange? = null,
)

/** The typed view is for the app. Native guidance and stored trips use the complete wire object. */
@Serializable(with = CampusRouteWireSerializer::class)
class CampusRoute internal constructor(
    internal val wire: JsonObject, private val view: CampusRouteView,
) {
    val mode get() = view.mode
    val geometry get() = view.geometry
    val geometry_offsets_m get() = view.geometry_offsets_m
    val distance_m get() = view.distance_m
    val duration_s get() = view.duration_s
    val segments get() = view.segments
    val maneuvers get() = view.maneuvers
    val via get() = view.via
    val path get() = view.path
    val mode_change get() = view.mode_change

    override fun equals(other: Any?) = other is CampusRoute && wire == other.wire
    override fun hashCode() = wire.hashCode()

    init {
        require(geometry.isNotEmpty() && geometry.size == path.size && geometry.size == geometry_offsets_m.size)
        require(path.indices.all { path[it].position == geometry[it] })
    }
    internal fun floorAt(distance: Double, level: Int): RouteVertex? {
        if (!distance.isFinite() || level <= 0) return null
        val at = geometry_offsets_m.indices.minByOrNull { kotlin.math.abs(geometry_offsets_m[it] - distance) } ?: return null
        return path[at].takeIf { it.level == level && it.building != null }
    }
}
internal object CampusRouteWireSerializer : KSerializer<CampusRoute> {
    override val descriptor: SerialDescriptor get() = CampusRouteView.serializer().descriptor

    override fun deserialize(decoder: Decoder): CampusRoute {
        val source = decoder as? JsonDecoder ?: throw SerializationException("A route requires JSON")
        val wire = source.decodeJsonElement() as? JsonObject ?: throw SerializationException("A route must be a JSON object")
        return CampusRoute(wire, WayfindProtocol.json.decodeFromJsonElement<CampusRouteView>(wire))
    }

    override fun serialize(encoder: Encoder, value: CampusRoute) {
        val output = encoder as? JsonEncoder ?: throw SerializationException("A route requires JSON")
        output.encodeJsonElement(value.wire)
    }
}

@Serializable data class ManeuverDistance(val maneuver: Maneuver, val distance_m: Double)
@Serializable data class VoicePrompt(val maneuver_index: Int, val stage: String, val text: String)
@Serializable data class NavigationUpdate(
    val distance_travelled_m: Double, val distance_remaining_m: Double, val eta_s: Double,
    val matched_position: List<Double>, val matched_distance_m: Double, val matched_level: Int,
    val current: ManeuverDistance, val next: ManeuverDistance?, val voice_prompts: List<VoicePrompt>,
    val off_route: Boolean, val arrived: Boolean, val active_mode: String? = null,
)
data class NavFix(val longitude: Double, val latitude: Double, val accuracy: Double,
                  val heading: Double?, val timestamp: Long, val speed: Double = 0.0, val level: Int = 0) {
    val position get() = listOf(longitude, latitude)
}
data class WalkEstimate(val seconds: Double, val arrival: String)
interface NavigationSession : AutoCloseable { fun update(fix: NavFix): NavigationUpdate }
interface RoutingEngine : AutoCloseable {
    fun route(request: RouteRequest): List<CampusRoute>
    fun navigate(route: CampusRoute): NavigationSession
    fun hasRoomTarget(id: String): Boolean = false
    /** Where a trip starts or ends on the network: a bicycle is left at the entrance of the building a place lies in. */
    fun endpoint(place: Place, mode: String, places: Map<String, Place>): Endpoint = when {
        mode == "walk" && hasRoomTarget(place.id) -> Endpoint.Target(place.id)
        mode == "bike" && top.hicancan.studev.map.Routing.inBuilding(place, places) -> top.hicancan.studev.map.Routing.building(place, places).routing
        else -> place.routing
    }
}
@Serializable private data class GraphContract(val format: String, val room_targets: Set<String> = emptySet())

object WayfindProtocol {
    // Kotlin defaults (three alternatives) intentionally differ from Rust's default (one).
    val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }
    fun request(request: RouteRequest) = json.encodeToString(request)
    internal fun roomTargets(graph: String): Set<String> = json.decodeFromString<GraphContract>(graph).let {
        require(it.format == WAYFIND_FORMAT) { "不支持此版本的校园路线" }
        it.room_targets
    }
}

/** Native objects are confined to the caller's IO mutex, including destruction. */
class Wayfind(graph: String) : RoutingEngine {
    private val roomTargets = WayfindProtocol.roomTargets(graph)
    private val router = top.hicancan.wayfind.Router(graph)
    override fun hasRoomTarget(id: String) = id in roomTargets
    override fun route(request: RouteRequest) = WayfindProtocol.json.decodeFromString<RouteResponse>(
        router.route(WayfindProtocol.request(request))).routes
    override fun navigate(route: CampusRoute): NavigationSession {
        val native = top.hicancan.wayfind.Navigator(route.wire.toString())
        return object : NavigationSession {
            override fun update(fix: NavFix) = WayfindProtocol.json.decodeFromString<NavigationUpdate>(native.update(
                fix.longitude, fix.latitude, fix.level, fix.accuracy, fix.heading, fix.timestamp.toDouble()))
            override fun close() = native.close()
        }
    }
    override fun close() = router.close()
    companion object {
        suspend fun load(repository: top.hicancan.studev.data.AcademicRepository): Wayfind {
            require(repository.release.formats.wayfind == WAYFIND_FORMAT) { "不支持此版本的校园路线" }
            return Wayfind(repository.bytes("space/仙林/network.json").decodeToString())
        }
    }
}

enum class TripPhase { Planning, Navigating, Arrived }
data class TripState(
    val phase: TripPhase = TripPhase.Planning, val update: NavigationUpdate? = null,
    val rerouting: Boolean = false, val reroutes: Int = 0,
) {
    fun accept(value: NavigationUpdate) = copy(
        phase = if (value.arrived) TripPhase.Arrived else TripPhase.Navigating,
        update = value, rerouting = value.off_route && !value.arrived,
    )
    val banner get() = update?.let { if (it.arrived) it.current else it.next ?: it.current }
}

fun metres(value: Double): String = if (value >= 1000) String.format(java.util.Locale.CHINA, "%.1f 公里", value / 1000)
    else "${value.toInt().coerceAtLeast(0)} 米"
fun minutes(seconds: Double) = kotlin.math.ceil(seconds / 60).toInt().coerceAtLeast(1)

/** Compact visual/accessibility caption; full instructions always come from the kernel. */
fun maneuverLabel(kind: String, modifier: String) = when (kind) {
    "stairs" -> "经过楼梯"; "lift" -> "乘电梯"; "door" -> "经过门口"
    "exit_stairs" -> "离开楼梯"; "exit_lift" -> "离开电梯"; "arrive" -> "到达"
    else -> when (modifier) {
        "left" -> "左转"; "right" -> "右转"; "slight_left" -> "向左前方"; "slight_right" -> "向右前方"
        "sharp_left" -> "向左后方"; "sharp_right" -> "向右后方"; else -> "直行"
    }
}
