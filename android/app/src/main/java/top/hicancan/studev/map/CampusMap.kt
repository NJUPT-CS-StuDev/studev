package top.hicancan.studev.map

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.encodeToString
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.serialization.json.*
import top.hicancan.studev.BuildConfig
import top.hicancan.studev.app.Tokens
import top.hicancan.studev.location.CampusLocation
import top.hicancan.studev.location.LocationStatus
import top.hicancan.studev.navigation.NavFix
import top.hicancan.studev.navigation.PlannerState
import top.hicancan.studev.navigation.TripPhase
import top.hicancan.studev.navigation.RouteVertex
import twinview.TwinRenderer

internal enum class FollowMode { None, Follow, Heading }

internal class CampusMapController(initial3d: Boolean = false, initialFollow: FollowMode = FollowMode.None) {
    internal var surface by mutableStateOf<CampusSurfaceView?>(null)
    var follow by mutableStateOf(initialFollow); private set
    var threeD by mutableStateOf(initial3d)
    val bearing get() = pose.bearing
    var navigationFollowing by mutableStateOf(true)
    internal var surfaceBounds by mutableStateOf<Rect?>(null)
    internal var plannerTopEdge by mutableStateOf<Float?>(null)
    internal var plannerBottomEdge by mutableStateOf<Float?>(null)
    internal var plannerWindowHeight = 0
    private var fitWitness: List<Any?>? = null
    internal var pose by mutableStateOf(MapPose(listOf(0.0,0.0)))
    internal var projected by mutableStateOf<Map<String, ScreenAnchor>>(emptyMap())
    internal var roomHeight by mutableStateOf<Double?>(null)
    internal var walkingNear by mutableStateOf(false); private set
    internal var walkingFloor by mutableStateOf<WalkingFloor?>(null); private set

    internal fun reportWalking(value: WalkingStatus?) {
        walkingNear = value?.near == true
        walkingFloor = value?.floor()
    }

    internal fun selectWalkingFloor(building: String?, level: Int): Boolean {
        val direction = walkingFloor?.directionTo(building, level) ?: return false
        if (direction != 0) update { it.stepWalkingFloor(direction > 0, SystemClock.uptimeMillis().toDouble()) }
        return true
    }
    internal var location by mutableStateOf<NavFix?>(null)
    internal var routeEndpoints by mutableStateOf<List<Pair<RouteVertex,String>>>(emptyList())
    internal var routeVertices by mutableStateOf<List<List<RouteVertex>>>(emptyList())
    internal var routeSnapshot: List<Any?>? = null
    private var labels = emptyMap<String, MapAnchor>()
    private var overlays = emptyMap<String, MapAnchor>()

    fun stopFollow() { follow = FollowMode.None }
    fun cycleFollow() {
        follow = when (follow) { FollowMode.None -> FollowMode.Follow; FollowMode.Follow -> FollowMode.Heading; FollowMode.Heading -> FollowMode.None }
        if (follow != FollowMode.None) applyFollow()
    }

    internal fun applyFollow() {
        val fix = location ?: return
        if (follow == FollowMode.None) return
        move(listOf(fix.longitude, fix.latitude), bearing = fix.heading?.takeIf { follow == FollowMode.Heading },
            pitch = if (threeD) 55.0 else 0.0, padding = Insets(), duration = Tokens.Motion.camera.toDouble())
    }

    internal fun update(action: (TwinRenderer) -> Unit) { surface?.update(action) }

    internal fun noteRouteFit(p: MapPose, anchors: Map<String,ScreenAnchor>, density: Float) {
        if (!BuildConfig.DEBUG) return
        if (routeVertices.isEmpty()) { fitWitness = null; return }
        val bounds = surfaceBounds ?: return
        val upper = plannerTopEdge ?: return
        val lower = plannerBottomEdge ?: return
        val first = anchors["endpoint/0"] ?: return
        val last = anchors["endpoint/1"] ?: return
        val positions = routeVertices.flatten().map { it.position }
        val routeBounds = Box2(positions.minOf { it[0] },positions.minOf { it[1] },positions.maxOf { it[0] },positions.maxOf { it[1] })
        val extent = routeExtentAtMinimum(routeBounds)
        val fit = routeViewportInsets(bounds,upper,lower,density,extent) ?: return
        val projected = routeVertices.flatMapIndexed { i, route -> route.indices.mapNotNull { j -> anchors["route/$i/$j"] } }
        val actual = projected.takeIf { it.isNotEmpty() }?.let {
            listOf(bounds.left + it.minOf { at -> at.x },bounds.top + it.minOf { at -> at.y },
                bounds.left + it.maxOf { at -> at.x },bounds.top + it.maxOf { at -> at.y })
        }
        val snapshot = listOf(bounds,upper,lower,p,first,last,actual)
        if (snapshot == fitWitness) return
        fitWitness = snapshot
        val formerInsetPx = plannerWindowHeight - (lower - upper) + 48 * density
        android.util.Log.d("CampusRouteFit",
            "surface=$bounds panels=$upper,$lower oldVerticalPx=$formerInsetPx newVerticalDp=${fit.top + fit.bottom}" +
                " firstRootPx=${bounds.left + first.x},${bounds.top + first.y} lastRootPx=${bounds.left + last.x},${bounds.top + last.y}" +
                " minZoomFootprintDp=$extent allRouteRootPx=$actual projected=${projected.size}/${positions.size} zoom=${p.zoom}")
    }

    internal fun watchLabels(next: Map<String, MapAnchor>) {
        if (labels != next) { labels = next; refreshAnchors() }
    }
    internal fun watchOverlays(next: Map<String, MapAnchor>) {
        if (overlays != next) { overlays = next; refreshAnchors() }
    }
    private fun refreshAnchors() { surface?.watch(labels + overlays) }

    internal fun attach(view: CampusSurfaceView) {
        if (surface !== view) { surface = view; routeSnapshot = null }
        refreshAnchors()
    }

    internal fun move(at: List<Double>? = null, zoom: Double? = null, bearing: Double? = null,
        pitch: Double? = null, padding: Insets? = null, duration: Double = 0.0) {
        val json = buildJsonObject {
            at?.let { put("center", buildJsonArray { it.forEach { coordinate -> add(JsonPrimitive(coordinate)) } }) }
            zoom?.let { put("zoom", it) }; bearing?.let { put("bearing", it) }; pitch?.let { put("pitch", it) }
            padding?.let { put("padding", mapJson.encodeToJsonElement(Insets.serializer(), it)) }
        }.toString()
        update { it.adjust(json, duration, 1.42, false) }
    }

    internal fun fit(bounds: Box2, padding: Insets, bearing: Double, pitch: Double,
        minZoom: Double?, maxZoom: Double?, duration: Double = 0.0) {
        val json = buildJsonObject {
            put("bounds", buildJsonArray {
                add(buildJsonArray { add(JsonPrimitive(bounds.west)); add(JsonPrimitive(bounds.south)) })
                add(buildJsonArray { add(JsonPrimitive(bounds.east)); add(JsonPrimitive(bounds.north)) })
            })
            put("options", buildJsonObject {
                put("padding", mapJson.encodeToJsonElement(Insets.serializer(),padding))
                put("bearing",bearing); put("pitch",pitch); maxZoom?.let { put("maxZoom",it) }
            })
            minZoom?.let { put("minZoom",it) }
        }.toString()
        update { it.fit(json, duration) }
    }
}

@Composable
internal fun CampusMap(
    controller: CampusMapController,
    source: SurfaceSource,
    dark: Boolean,
    locationGranted: Boolean,
    onLocationStatus: (LocationStatus) -> Unit,
    onReady: () -> Unit,
    onTap: (MapHit?) -> Unit,
    onLongPress: (MapPoint) -> Unit,
    onFailure: (Throwable) -> Unit,
    routeState: PlannerState,
    onRoute: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val location = remember(context) { CampusLocation.get(context) }
    val localFix by location.fix.collectAsStateWithLifecycle()
    val status by location.status.collectAsStateWithLifecycle()
    DisposableEffect(lifecycle, location, locationGranted, routeState.active) {
        val owner = Any()
        fun updateOwner() {
            if (locationGranted && !routeState.active && lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
                location.acquire(owner)
            else location.release(owner)
        }
        val observer = LifecycleEventObserver { _, _ -> updateOwner() }
        lifecycle.addObserver(observer); updateOwner()
        onDispose { lifecycle.removeObserver(observer); location.release(owner) }
    }
    LaunchedEffect(status,locationGranted) { if (locationGranted) onLocationStatus(status) }
    LaunchedEffect(localFix,routeState.fix,routeState.trip.update,locationGranted,routeState.active) {
        controller.location = if (!locationGranted) null else if (routeState.trip.phase != TripPhase.Planning) {
            routeState.fix?.let { fix ->
                val matched = routeState.trip.update?.takeUnless { it.off_route }?.matched_position
                if (matched == null) fix else fix.copy(longitude = matched[0],latitude = matched[1])
            }
        } else localFix
        if (!routeState.active) controller.applyFollow()
    }
    LaunchedEffect(controller.surface, routeState.routes, routeState.selected, routeState.open, dark,
        controller.surfaceBounds, controller.plannerTopEdge, controller.plannerBottomEdge) {
        if (controller.surface != null) controller.routes(routeState, density, !controller.walkingNear)
    }
    LaunchedEffect(controller.surface, source) {
        val surface = controller.surface ?: return@LaunchedEffect
        val walking = try { source.walkingArtifacts() }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) { onFailure(error); return@LaunchedEffect }
        if (controller.surface === surface) {
            surface.update { it.configureWalking(walking.entities, walking.model, walking.graph) }
        }
    }
    LaunchedEffect(controller.surface, routeState.open, routeState.active, routeState.mode, routeState.route) {
        val path = routeState.route?.path?.takeIf {
            routeState.open && !routeState.active && routeState.mode == "walk" && it.size >= 2
        }
        val staged = mapJson.encodeToString(path)
        controller.update { it.setWalkingRoute(staged) }
    }
    LaunchedEffect(routeState.active) { if (routeState.active) controller.navigationFollowing = true }
    LaunchedEffect(controller.surface, routeState.fix, routeState.trip.phase, controller.navigationFollowing) {
        if (controller.surface != null && routeState.trip.phase != TripPhase.Planning) controller.navigationPosition(routeState, density)
    }
    LaunchedEffect(controller.location, controller.routeEndpoints, controller.routeVertices, routeState.open, controller.surface) {
        controller.watchOverlays(buildMap {
            controller.location?.let { fix ->
                put("location", MapAnchor(listOf(fix.longitude,fix.latitude)))
                put("location-radius", MapAnchor(listOf(fix.longitude,fix.latitude+fix.accuracy/111320.0)))
            }
            controller.routeEndpoints.forEachIndexed { i,(at,_) -> put("endpoint/$i",at.anchor()) }
            controller.routeVertices.forEachIndexed { i, route -> route.forEachIndexed { j, at -> put("route/$i/$j", at.anchor()) } }
        })
    }
    DisposableEffect(source,controller) { onDispose {
        controller.surface = null; controller.surfaceBounds = null; controller.projected = emptyMap()
        controller.reportWalking(null)
    } }
    TwinSurface(source, onReady = { controller.attach(it); onReady() },
        onFrame = { pose, screen, room, walking ->
            controller.pose = pose; controller.projected = screen; controller.roomHeight = room
            controller.reportWalking(walking)
            controller.noteRouteFit(pose,screen,density)
        },
        onGesture = {
            // A hand gesture pauses location following as before, never an animation started by a button.
            controller.navigationFollowing = false
            controller.stopFollow()
        },
        onClick = { point, hit ->
            if (routeState.open) {
                if (!routeState.active) controller.routeAt(point, 12 * density)?.let(onRoute)
            } else onTap(hit)
        },
        onLongPress = { if (!routeState.open) onLongPress(it) }, onFailure = onFailure,
        modifier = modifier.onGloballyPositioned { controller.surfaceBounds = it.boundsInRoot() })
}
