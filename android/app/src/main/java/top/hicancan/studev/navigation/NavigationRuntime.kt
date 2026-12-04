package top.hicancan.studev.navigation

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.core.content.ContextCompat
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import top.hicancan.studev.BuildConfig
import top.hicancan.studev.data.Place
import top.hicancan.studev.data.CampusPackage
import top.hicancan.studev.data.roomDisplayName
import top.hicancan.studev.location.CampusLocation

data class PlannerState(
    val open: Boolean = false, val origin: Place? = null, val destination: Place? = null,
    val destinationIsMyPosition: Boolean = false,
    val missingOrigin: Boolean = false,
    val mode: String = "walk", val avoidSteps: Boolean = false,
    val routes: List<CampusRoute> = emptyList(), val selected: Int = 0,
    val busy: Boolean = false, val error: String? = null, val trip: TripState = TripState(),
    val fix: NavFix? = null, val muted: Boolean = false, val notice: String? = null,
    val simulating: Boolean = false, val destinationLabel: String? = null, val originLabel: String? = null,
) {
    val route get() = routes.getOrNull(selected)
    val originName get() = originLabel ?: origin?.displayName(emptyMap()) ?: "我的位置"
    val destinationName get() = if (destinationIsMyPosition) "我的位置" else visibleRouteText(destinationLabel ?: destination?.displayName(emptyMap()) ?: "目的地")
    val active get() = trip.phase == TripPhase.Navigating
    val sameAccess get() = !busy && error == null && routes.isEmpty() && !destinationIsMyPosition && origin != null && destination != null && (origin.id == destination.id || top.hicancan.studev.map.Routing.sameAccess(origin, destination))
    fun swapped() = copy(origin = if (destinationIsMyPosition) null else destination,
        destination = origin, destinationIsMyPosition = origin == null,
        originLabel = if (destinationIsMyPosition) null else destinationLabel, destinationLabel = originLabel)
}

/** Small durable record used only while a foreground navigation trip is active. */
@Serializable
data class PersistedNavigationSession(
    val route: CampusRoute,
    val destinationLabel: String,
    val mode: String,
    val avoidSteps: Boolean,
    val destination: Endpoint,
)

class NavigationSessionStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences("navigation-session-v5", Context.MODE_PRIVATE)
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    fun save(record: PersistedNavigationSession) {
        // The service is started immediately after this call. Commit the small
        // session record before returning so a process kill cannot lose resume state.
        check(preferences.edit().putString("record", json.encodeToString(record)).commit())
    }

    fun load(): PersistedNavigationSession? {
        val raw=preferences.getString("record", null) ?: return null
        return runCatching { json.decodeFromString<PersistedNavigationSession>(raw) }
            .getOrElse { clear(); null }
    }

    fun clear() { preferences.edit().remove("record").commit() }
}

/** Process session outlives Activities. The foreground service owns live updates and speech. */
@android.annotation.SuppressLint("LogNotTimber")
class NavigationRuntime private constructor(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutex = Mutex()
    private var engine: RoutingEngine? = null
    private var mapBase: String? = null
    private var session: NavigationSession? = null
    private var planning: Job? = null
    private var goal: Endpoint? = null
    private var restored = false
    private var generation = 0
    private var lastTimestamp = 0L
    private var lastFixTimestamp = -1L
    private var lastReroute = Long.MIN_VALUE / 2
    private var voiceWarningShown = false
    private var placeIndex: Map<String, Place> = emptyMap()
    private val _state = MutableStateFlow(PlannerState())
    val state = _state.asStateFlow()
    fun places(): Map<String, Place> = placeIndex
    val location = CampusLocation.get(context)
    private val persisted = NavigationSessionStore(context)
    private val settings = context.getSharedPreferences("campus-settings", Context.MODE_PRIVATE)
    @Volatile var simulationPaused = false
        private set
    @Volatile var simulationCommand: String? = null
    init {
        val record = persisted.load()
        scope.launch {
            try { native { engine() } }
            catch (e: CancellationException) { throw e } catch (_: Exception) { return@launch }
            _state.update { state -> val requested = state.destination ?: (record?.destination as? Endpoint.Target)?.id?.let(placeIndex::get); state.copy(destination = requested, originLabel = state.origin?.let(::placeLabel), destinationLabel = requested?.let(::placeLabel) ?: state.destinationLabel) }
        }
        record?.let { record ->
            restored = true
            goal = record.destination
            _state.value = PlannerState(
                mode = record.mode,
                avoidSteps = record.avoidSteps,
                routes = listOf(record.route),
                destinationLabel = record.destinationLabel,
            )
        }
    }
    fun debugCommand(command: String) {
        if (!BuildConfig.DEBUG) return
        if (command == "pause") simulationPaused = !simulationPaused else simulationCommand = command
    }
    fun exportRoute() {
        if (!BuildConfig.DEBUG) return
        val route = state.value.route ?: return
        scope.launch {
            withContext(Dispatchers.IO) {
                java.io.File(context.getExternalFilesDir(null), "route.json").writeText(kotlinx.serialization.json.Json.encodeToString(route))
            }
            notice("路线已导出，可用 android/tooling/replay.ps1 回放。")
        }
    }
    private suspend fun <T> native(block: suspend () -> T): T = withContext(Dispatchers.IO) { mutex.withLock { block() } }
    /** A running trip owns its snapshot. A new plan reads places and roads from one current reader. */
    private suspend fun engine(): RoutingEngine {
        if (state.value.active) engine?.let { return it }
        val repository = top.hicancan.studev.data.AcademicRepository.open(context)
        if (engine == null || mapBase != repository.release.map_base) {
            val campus = CampusPackage.load(context, repository)
            val next = Wayfind.load(repository)
            session?.close(); session = null
            engine?.close()
            placeIndex = campus.byId; engine = next; mapBase = repository.release.map_base
            _state.update { current ->
                val source = current.origin?.id?.let(placeIndex::get)
                val destination = current.destination?.id?.let(placeIndex::get)
                current.copy(origin = source, destination = destination,
                    originLabel = source?.let(::placeLabel), destinationLabel = destination?.let(::placeLabel) ?: current.destinationLabel)
            }
        }
        return checkNotNull(engine)
    }
    private fun roadEndpoint(router: RoutingEngine, requested: Endpoint, mode: String): Endpoint = when (requested) {
        is Endpoint.Position -> requested
        is Endpoint.Target -> router.endpoint(placeIndex.getValue(requested.id), mode)
    }
    private fun placeLabel(place: Place): String = if (placeIndex.containsKey(top.hicancan.studev.map.Routing.accessId(place))) top.hicancan.studev.map.Routing.name(place, placeIndex) else if (place.kind == "room") roomDisplayName(place.id, placeIndex + (place.id to place)).orEmpty() else place.displayName(placeIndex)
    /** How long the kernel says it takes to walk between two points. */
    suspend fun walk(from: Endpoint, to: Place): WalkEstimate? = native {
        val router = engine()
        val target = placeIndex.getValue(to.id)
        val access = top.hicancan.studev.map.Routing.access(target, placeIndex)
        router.route(RouteRequest(from, router.endpoint(target,"walk"), "walk", false, 100.0, 1)).firstOrNull()?.let { WalkEstimate(it.duration_s, top.hicancan.studev.map.Routing.name(access, placeIndex) + if (access.kind == "building") "入口" else "") }
    }
    fun open(destination: Place, origin: Place? = null, missingOrigin: Boolean = false, mode: String = "walk") {
        if (state.value.active) return
        planning?.cancel(); ++generation
        _state.value = PlannerState(open = true, destination = destination, origin = origin, missingOrigin = missingOrigin, mode = mode,
            destinationLabel = placeLabel(destination), originLabel = origin?.let(::placeLabel),
            error = if (missingOrigin) "没有找到出发地。" else null)
        if (!missingOrigin) plan()
    }
    fun origin(place: Place?) { _state.update { it.copy(origin = place, originLabel = place?.let(::placeLabel), missingOrigin = false) }; plan() }
    fun destination(place: Place) { _state.update { it.copy(destination = place, destinationIsMyPosition = false, destinationLabel = placeLabel(place)) }; plan() }
    fun swap() {
        _state.update { it.swapped() }; plan()
    }
    fun mode(mode: String) { _state.update { it.copy(mode = mode) }; plan() }
    fun avoidSteps(avoid: Boolean) { _state.update { it.copy(avoidSteps = avoid) }; plan() }
    fun choose(index: Int) { if (!state.value.active && index in state.value.routes.indices) _state.update { it.copy(selected = index) } }
    fun mute() { _state.update { it.copy(muted = !it.muted) } }
    fun notice(text: String?) { _state.update { it.copy(notice = text) } }
    fun voiceUnavailable() {
        if (voiceWarningShown) return
        voiceWarningShown = true
        notice("此设备没有可用的中文语音，请按屏幕指引前行。可在系统中安装中文语音。")
    }
    fun plan() {
        restored = false
        planning?.cancel()
        val version = ++generation
        val current = state.value
        if (current.missingOrigin) return
        val destination = current.destination
        if (destination == null && !current.destinationIsMyPosition) return
        val at = location.fix.value?.takeIf { SystemClock.elapsedRealtime() - it.timestamp < 30_000 }
        if ((current.origin == null || current.destinationIsMyPosition) && at == null) {
            // The first fix often arrives moments after the map opens: wait for it before giving up.
            _state.update { it.copy(routes = emptyList(), busy = true, error = null) }
            planning = scope.launch {
                val fix = withTimeoutOrNull(FIRST_FIX_MS) { location.fix.first { it != null && SystemClock.elapsedRealtime() - it.timestamp < 30_000 } }
                if (fix != null) plan()
                else _state.update { it.copy(busy = false,
                    error = "尚未获得当前位置。请开启定位，或选择${if (current.destinationIsMyPosition) "终点" else "起点"}。") }
            }
            return
        }
        val endpoint = if (current.destinationIsMyPosition) Endpoint.Position(at!!.position,at.level) else Endpoint.Target(destination!!.id)
        goal = null
        _state.update { it.copy(busy = true, error = null, routes = emptyList(), selected = 0, trip = TripState()) }
        planning = scope.launch {
            try {
                val result = native {
                    val router = engine()
                    val source = current.origin?.id?.let(placeIndex::getValue)
                    val target = (endpoint as? Endpoint.Target)?.id?.let(placeIndex::getValue)
                    val hasIndoors = current.mode == "walk" &&
                        (source?.let { router.hasRoomTarget(it.id) } == true || target?.let { router.hasRoomTarget(it.id) } == true)
                    if (source != null && target != null && (source.id == target.id ||
                            !hasIndoors && top.hicancan.studev.map.Routing.sameAccess(source, target))) null
                    else router.route(RouteRequest(source?.let { router.endpoint(it,current.mode) } ?: Endpoint.Position(at!!.position,at.level),
                        roadEndpoint(router,endpoint,current.mode), current.mode, current.mode == "walk" && current.avoidSteps))
                }
                if (version == generation) {
                    goal = if (current.destinationIsMyPosition) endpoint else Endpoint.Target(destination!!.id)
                    _state.update { it.copy(routes = result.orEmpty(), busy = false,
                        error = if (result?.isEmpty() == true) "没找到能走的路线，试试换个起点、终点或出行方式。" else null) }
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { if (version == generation) _state.update { it.copy(busy = false,
                error = if (current.destinationIsMyPosition && e.message.orEmpty().contains("snap", true))
                    "我的位置不在校园道路附近（超出 100 米吸附范围）。请选择校园内的终点。"
                else routeError(e, current.origin == null)) } }
        }
    }
    fun start(simulated: Boolean = false, speed: Double = 1.0) {
        if (state.value.route == null || state.value.busy || state.value.active) return
        if (simulated && !BuildConfig.DEBUG) return
        try {
            notice(null)
            val route = checkNotNull(state.value.route)
            persisted.save(PersistedNavigationSession(route, state.value.destinationName, state.value.mode, state.value.avoidSteps,
                destination = checkNotNull(goal)))
            val firstNavigation = !settings.getBoolean("navigation-guidance-started", false)
            if (firstNavigation) settings.edit().putBoolean("navigation-guidance-started", true)
                .putBoolean("navigation-guidance-pending", true).apply()
            if (firstNavigation) notice("息屏继续导航需要后台权限，可以在“我 → 后台导航”打开。")
            ContextCompat.startForegroundService(context, Intent(context, NavigationService::class.java)
                .putExtra("simulate", simulated).putExtra("speed", speed))
        } catch (_: RuntimeException) {
            persisted.clear()
            notice("现在还不能导航。请打开系统定位，并允许 StuDev 获取位置。")
        }
    }
    suspend fun begin(simulated: Boolean) {
        var route = state.value.route ?: return
        if (restored) {
            val previous = state.value
            route = native {
                val router = engine()
                val fix = location.fix.value
                val start = route.path.first()
                router.route(RouteRequest(Endpoint.Position(fix?.position ?: start.position,fix?.level ?: start.level),
                    roadEndpoint(router,checkNotNull(goal),previous.mode), previous.mode, previous.avoidSteps, alternatives = 1)).firstOrNull()
            } ?: error("无法恢复这条路线，请重新选择起终点。")
            restored = false
            _state.update { it.copy(routes = listOf(route), selected = 0) }
        }
        native { session?.close(); session = checkNotNull(engine).navigate(route) }
        lastTimestamp = 0; lastFixTimestamp = -1; lastReroute = Long.MIN_VALUE / 2
        simulationPaused = false; simulationCommand = null
        _state.update { it.copy(open = true, trip = TripState(TripPhase.Navigating), simulating = simulated) }
    }
    suspend fun feed(fix: NavFix): List<VoicePrompt> {
        if (!state.value.active) return emptyList()
        if (fix.timestamp < lastFixTimestamp) return emptyList()
        // Compass frames update the camera, but are not additional GPS evidence for off-route.
        if (fix.timestamp == lastFixTimestamp) { _state.update { it.copy(fix = fix) }; return emptyList() }
        lastFixTimestamp = fix.timestamp
        val timestamp = maxOf(lastTimestamp + 1, fix.timestamp)
        lastTimestamp = timestamp
        val value = native { session?.update(fix.copy(timestamp = timestamp)) } ?: return emptyList()
        _state.update { it.copy(fix = fix, trip = it.trip.accept(value), notice = if (value.arrived) null else it.notice) }
        if (value.off_route && timestamp - lastReroute > 10_000) {
            lastReroute = timestamp
            _state.update { it.copy(notice = "重新规划路线", trip = it.trip.copy(rerouting = true)) }
            val current = state.value
            try {
                val routes = native {
                    val router = engine()
                    router.route(RouteRequest(Endpoint.Position(fix.position,fix.level),
                        roadEndpoint(router,checkNotNull(goal),current.mode), current.mode, current.mode == "walk" && current.avoidSteps, alternatives = 1))
                }
                val route = routes.first()
                native { session?.close(); session = engine().navigate(route) }
                _state.update { it.copy(origin = null, routes = routes, selected = 0,
                    trip = TripState(TripPhase.Navigating, reroutes = it.trip.reroutes + 1)) }
                android.util.Log.i("StudevNav", "reroute complete")
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { notice("暂时找不到新路线。请回到校园道路，导航会再试一次。") }
            return emptyList()
        }
        return value.voice_prompts
    }
    suspend fun finishSession(clearPersisted: Boolean = false) {
        native { session?.close(); session = null }
        if (clearPersisted) persisted.clear()
    }
    fun stop(close: Boolean = false) {
        ++generation; planning?.cancel()
        persisted.clear()
        context.stopService(Intent(context, NavigationService::class.java))
        _state.update { if (close) PlannerState() else it.copy(trip = TripState(), fix = null, simulating = false, notice = null) }
        scope.launch { finishSession() }
    }
    fun serviceStopped() {
        if (state.value.active) {
            _state.update { it.copy(notice = "后台导航暂时停止，系统将尝试恢复") }
        } else {
            persisted.clear()
            scope.launch { finishSession() }
        }
    }
    companion object {
        // get() retains only applicationContext, never an Activity.
        @android.annotation.SuppressLint("StaticFieldLeak")
        @Volatile private var instance: NavigationRuntime? = null
        fun get(context: Context): NavigationRuntime = instance ?: synchronized(this) {
            instance ?: NavigationRuntime(context.applicationContext).also { instance = it }
        }
        const val FIRST_FIX_MS = 12_000L
        fun routeError(e: Exception, myPosition: Boolean) = when {
            e.message.orEmpty().contains("snap", true) && myPosition -> "您目前不在校园道路附近（超出 100 米吸附范围）。请选择校园内的起点。"
            e.message.orEmpty().contains("snap", true) -> "起终点附近没有可通行道路，请更换地点。"
            e.message.orEmpty().contains("unknown target", true) -> "校园数据缺少该地点的导航目标，请更新数据后重试。"
            else -> "没找到能走的路线，试试换个起点、终点或出行方式。"
        }
    }
}

/** Canonical IDs stay in the map package; the campus prefix is not user text. */
fun visibleRouteText(text: String): String = text.replace("仙林/", "")
