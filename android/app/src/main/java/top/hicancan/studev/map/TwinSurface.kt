package top.hicancan.studev.map

import android.content.Context
import android.graphics.PointF
import android.graphics.Rect
import android.hardware.input.InputManager
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewConfiguration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import top.hicancan.studev.BuildConfig
import top.hicancan.studev.data.AcademicRepository
import top.hicancan.studev.data.TwinFiles
import twinview.PresentedFrame
import twinview.TwinRenderer
import twinview.TwinSurfaceHandle
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.hypot

@Serializable internal data class MapPoint(val longitude: Double, val latitude: Double)
@Serializable internal data class Insets(val top: Double = 0.0, val right: Double = 0.0, val bottom: Double = 0.0, val left: Double = 0.0)
@Serializable internal data class MapPose(val center: List<Double>, val zoom: Double = 15.75,
    val bearing: Double = -24.0, val pitch: Double = 52.0, val padding: Insets = Insets())
@Serializable internal data class MapAnchor(val at: List<Double>, val heightM: Double? = null,
    val building: String? = null, val floor: Boolean = false)
@Serializable internal data class ScreenAnchor(val x: Float, val y: Float, val depthM: Double)
@Serializable internal data class MapHit(val building: String, val room: String? = null)

internal val mapJson = Json { ignoreUnknownKeys = true; explicitNulls = false }
private val cameraJson = Json(mapJson) { encodeDefaults = true }
internal fun encodeCamera(pose: MapPose) = cameraJson.encodeToString(pose)
internal fun Pair<Double, Double>.list() = listOf(first, second)

internal data class WalkingArtifacts(val entities: String, val model: String, val graph: String)

internal class SurfaceSource(private val files: TwinFiles, private val repository: AcademicRepository,
    private val pose: MapPose, private val solar: Pair<Double, Double>) {
    suspend fun walkingArtifacts(): WalkingArtifacts = coroutineScope {
        val entities = async { repository.bytes("space/仙林/entities.json").decodeToString() }
        val model = async { repository.bytes("space/仙林/model.json").decodeToString() }
        val network = async { repository.bytes("space/仙林/network.json").decodeToString() }
        WalkingArtifacts(entities.await(), model.await(), network.await())
    }
    fun open(): TwinRenderer = files.openPack().use { fd ->
        require(fd.startOffset >= 0 && fd.length > 0) { "校园地图包长度无效" }
        TwinRenderer.openAsset(files.manifest, fd.parcelFileDescriptor.fd, fd.startOffset.toULong(),
            fd.length.toULong(), encodeCamera(pose), solar.first, solar.second)
    }
}

@Composable
internal fun TwinSurface(source: SurfaceSource, onReady: (CampusSurfaceView) -> Unit,
    onFrame: (MapPose, Map<String, ScreenAnchor>, Double?, WalkingStatus?) -> Unit,
    onGesture: () -> Unit, onClick: (PointF, MapHit?) -> Unit, onLongPress: (MapPoint) -> Unit,
    onFailure: (Throwable) -> Unit, modifier: Modifier = Modifier) {
    val ready by rememberUpdatedState(onReady)
    val frame by rememberUpdatedState(onFrame)
    val gesture by rememberUpdatedState(onGesture)
    val click by rememberUpdatedState(onClick)
    val hold by rememberUpdatedState(onLongPress)
    val failure by rememberUpdatedState(onFailure)
    AndroidView(
        factory = { context -> CampusSurfaceView(context, source, { ready(it) }, { a,b,c,d -> frame(a,b,c,d) },
            { gesture() }, { a,b -> click(a,b) }, { hold(it) }, { failure(it) }) },
        modifier = modifier, onReset = null, onRelease = CampusSurfaceView::close,
    )
}

/** Surface lifetime stays on the UI thread; only the worker touches the retained GPU/window. */
internal class CampusSurfaceView(context: Context, private val source: SurfaceSource,
    private val onReady: (CampusSurfaceView) -> Unit,
    private val onFrame: (MapPose, Map<String, ScreenAnchor>, Double?, WalkingStatus?) -> Unit,
    private val onGesture: () -> Unit,
    private val onClick: (PointF, MapHit?) -> Unit, private val onLongPress: (MapPoint) -> Unit,
    private val onFailure: (Throwable) -> Unit,
) : SurfaceView(context), SurfaceHolder.Callback, AutoCloseable {
    private val thread = HandlerThread("twinview-render").also { it.start() }
    private val worker = Handler(thread.looper)
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private val ticket = AtomicInteger()
    private val density = resources.displayMetrics.density
    private var renderer: TwinRenderer? = null
    private var attached = -1
    private var queued = false
    private var retries = 0
    private var scheduled: Runnable? = null
    private var anchors: Map<String, MapAnchor> = emptyMap()
    private var pointBuffer = "[]"
    @Volatile private var closed = false
    @Volatile private var token = 0
    @Volatile private var heldToken = -1
    private var down: PointF? = null
    private var hold: Runnable? = null
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var nearWalking = false
    private var lastWalkTrace: List<Any?>? = null
    private val inputManager = context.getSystemService(InputManager::class.java)
    private var padId = -1
    private var padBoost = false
    private var padAxes = FloatArray(4)
    private val padListener = object : InputManager.InputDeviceListener {
        override fun onInputDeviceAdded(id: Int) = Unit
        override fun onInputDeviceChanged(id: Int) = Unit
        override fun onInputDeviceRemoved(id: Int) {
            if (id == padId) { padId = -1; padBoost = false; padAxes = FloatArray(4); sendPad() }
        }
    }

    init {
        holder.addCallback(this); isClickable = true; isLongClickable = true
        isFocusable = true; isFocusableInTouchMode = true
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        inputManager?.registerInputDeviceListener(padListener, main)
    }

    override fun onDetachedFromWindow() {
        inputManager?.unregisterInputDeviceListener(padListener)
        super.onDetachedFromWindow()
    }

    override fun surfaceCreated(holder: SurfaceHolder) { generation.incrementAndGet() }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (closed || width <= 0 || height <= 0) return
        val current = generation.get()
        val request = ticket.incrementAndGet()
        val surfaceToken = try { TwinSurfaceHandle.acquire(holder.surface) } catch (error: LinkageError) {
            onFailure(error); return
        }
        if (surfaceToken == 0L) { onFailure(IllegalStateException("无法保留地图画面")); return }
        val posted = worker.post {
            guarded {
                try {
                    if (closed || current != generation.get() || request != ticket.get()) return@guarded
                    val core = renderer ?: source.open().also { renderer = it }
                    if (closed || current != generation.get() || request != ticket.get()) return@guarded
                    if (attached != current) {
                        core.attach(surfaceToken.toULong(), width.toUInt(), height.toUInt(), density)
                        attached = current
                    } else core.resize(width.toUInt(), height.toUInt())
                    retries = 0
                    schedule()
                } finally { TwinSurfaceHandle.release(surfaceToken) }
            }
        }
        if (!posted) TwinSurfaceHandle.release(surfaceToken)
    }

    private fun guarded(action: () -> Unit) {
        try { action() } catch (error: Exception) { failure(error) } catch (error: LinkageError) { failure(error) }
    }
    private fun failure(error: Throwable) { main.post { if (!closed) onFailure(error) } }

    /** Commands and touch samples are ordered on the same worker; multiple changes coalesce into one frame. */
    internal fun update(action: (TwinRenderer) -> Unit) {
        if (closed) return
        worker.post { if (!closed) guarded { renderer?.let { action(it); schedule() } } }
    }

    internal fun watch(wanted: Map<String, MapAnchor>) {
        if (closed) return
        worker.post {
            if (!closed && wanted != anchors) {
                anchors = wanted
                pointBuffer = mapJson.encodeToString(wanted.values.toList())
                schedule()
            }
        }
    }

    private fun schedule(delay: Long = 0) {
        if (queued || closed || attached != generation.get()) return
        queued = true
        val call = Runnable { queued = false; scheduled = null; guarded { draw() } }
        scheduled = call
        worker.postDelayed(call, delay)
    }

    private fun draw() {
        val current = generation.get()
        if (closed || attached != current) return
        val core = renderer ?: return
        val packet: PresentedFrame? = core.drawFrame(SystemClock.uptimeMillis().toDouble())
        if (packet == null) {
            if (++retries < 12) schedule(32)
            else failure(IllegalStateException("地图没有显示画面"))
            return
        }
        retries = 0
        val pose = mapJson.decodeFromString<MapPose>(packet.pose)
        val action = mapJson.parseToJsonElement(packet.input).jsonObject
        val projections = if (anchors.isEmpty()) emptyMap() else {
            val values = mapJson.decodeFromString<List<ScreenAnchor?>>(core.projectPoints(pointBuffer))
            anchors.keys.zip(values).mapNotNull { (key, value) ->
                value?.let { key to it.copy(x = it.x * density, y = it.y * density) }
            }.toMap()
        }
        val room = action["roomHeight"]?.jsonPrimitive?.doubleOrNull
        val walking = action["walk"]?.takeUnless { it is JsonNull }?.let { mapJson.decodeFromJsonElement<WalkingStatus>(it) }
        val clicked = action["click"]?.takeUnless { it is JsonNull }?.jsonArray?.let {
            val event = it[1].jsonPrimitive.int
            if (event == heldToken) null else {
                val x = it[0].jsonArray[0].jsonPrimitive.double
                val y = it[0].jsonArray[1].jsonPrimitive.double
                val hit = mapJson.decodeFromString<MapHit?>(core.pickAt(x, y, 4.0))
                Triple(event, PointF((x * density).toFloat(), (y * density).toFloat()), hit)
            }
        }
        main.post {
            if (closed || current != generation.get()) return@post
            if (packet.first) {
                if (BuildConfig.DEBUG) android.util.Log.i("CampusMap", "First native frame: ${packet.width}x${packet.height}, draws=${packet.draws}, eager=${packet.eagerWireBytes}")
                onReady(this)
            }
            nearWalking = walking?.near == true
            if (BuildConfig.DEBUG && walking != null) {
                val trace = listOf(walking.near, walking.firstPersonWeight >= 0.999, walking.support, walking.progress)
                if (trace != lastWalkTrace) {
                    lastWalkTrace = trace
                    android.util.Log.d("CampusWalk", "weight=${walking.firstPersonWeight} eyeM=${walking.eyeOverSupportM} support=${walking.support} progress=${walking.progress}")
                }
            }
            onFrame(pose, projections, room, walking)
            if (action["gesture"]?.jsonPrimitive?.booleanOrNull == true) onGesture()
            clicked?.takeUnless { it.first == heldToken }?.let { onClick(it.second, it.third) }
        }
        if (packet.moving || packet.moreVisible) schedule(if (packet.moving) 12 else 24)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val action = event.actionMasked
        if (closed) return false
        when (action) {
            MotionEvent.ACTION_DOWN -> {
                token++
                heldToken = -1
                if (!hasFocus()) requestFocus()
                down = PointF(event.x, event.y)
                val id = token; val point = down!!
                // The shared near-ground recognizer owns stationary touch holds.
                if (!nearWalking) hold = Runnable {
                    if (token != id || closed) return@Runnable
                    heldToken = id
                    performLongClick()
                    update { core ->
                        core.inputEvents("""[{"type":"cancel"}]""", SystemClock.uptimeMillis().toDouble())
                        val p = mapJson.decodeFromString<List<Double>?>(core.unprojectPoint(
                            (point.x / density).toDouble(), (point.y / density).toDouble()))
                        p?.let { main.post { if (!closed) onLongPress(MapPoint(it[0],it[1])) } }
                    }
                }.also { main.postDelayed(it, ViewConfiguration.getLongPressTimeout().toLong()) }
            }
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> cancelHold()
            MotionEvent.ACTION_MOVE -> down?.let { if (hypot(event.x - it.x, event.y - it.y) > touchSlop) cancelHold() }
        }
        if (heldToken == token && action != MotionEvent.ACTION_DOWN) return true
        val batches = when (action) {
            MotionEvent.ACTION_CANCEL -> listOf(event.eventTime.toDouble() to """[{"type":"cancel"}]""")
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_MOVE,
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> buildList {
                // Android can deliver coalesced MOVE samples. Snapshot every
                // timestamp/coordinate while the MotionEvent is still valid.
                if (action == MotionEvent.ACTION_MOVE) for (sample in 0 until event.historySize) {
                    add(event.getHistoricalEventTime(sample).toDouble() to pointerBatch(event, sample))
                }
                add(event.eventTime.toDouble() to pointerBatch(event))
            }
            else -> return true
        }
        update { core -> for ((time, json) in batches) core.inputEvents(json, time) }
        if (action == MotionEvent.ACTION_UP) performClick()
        return true
    }

    private fun pointerBatch(event: MotionEvent, sample: Int? = null): String = buildJsonArray {
        for (i in 0 until event.pointerCount) {
            val phase = when {
                sample != null || i != event.actionIndex || event.actionMasked == MotionEvent.ACTION_MOVE -> "move"
                event.actionMasked == MotionEvent.ACTION_DOWN || event.actionMasked == MotionEvent.ACTION_POINTER_DOWN -> "down"
                else -> "up"
            }
            val x = if (sample == null) event.getX(i) else event.getHistoricalX(i, sample)
            val y = if (sample == null) event.getY(i) else event.getHistoricalY(i, sample)
            add(buildJsonObject {
                put("type", "pointer"); put("id", event.getPointerId(i)); put("device", "touch"); put("phase", phase)
                put("point", buildJsonArray { add(JsonPrimitive((x / density).toDouble())); add(JsonPrimitive((y / density).toDouble())) })
                put("token", token)
            })
        }
    }.toString()

    private fun sendInput(json: JsonObject, nowMs: Double = SystemClock.uptimeMillis().toDouble()) {
        update { it.inputEvents(JsonArray(listOf(json)).toString(), nowMs) }
    }

    private fun sendPad() = sendInput(buildJsonObject {
        put("type", "controller")
        fun pair(x: Float, y: Float) = JsonArray(listOf(JsonPrimitive(x), JsonPrimitive(-y)))
        put("moveAxis", pair(padAxes[0], padAxes[1])); put("lookAxis", pair(padAxes[2], padAxes[3]))
        put("boost", padBoost)
    })

    private fun key(code: Int, pressed: Boolean, event: KeyEvent): Boolean {
        if (code == KeyEvent.KEYCODE_BUTTON_THUMBL) {
            padId = event.deviceId; padBoost = pressed; sendPad(); return true
        }
        val name = when (code) {
            KeyEvent.KEYCODE_W -> "KeyW"; KeyEvent.KEYCODE_A -> "KeyA"
            KeyEvent.KEYCODE_S -> "KeyS"; KeyEvent.KEYCODE_D -> "KeyD"
            KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp"; KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown"
            KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft"; KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
            KeyEvent.KEYCODE_Q -> "KeyQ"; KeyEvent.KEYCODE_E -> "KeyE"
            KeyEvent.KEYCODE_PAGE_UP -> "PageUp"; KeyEvent.KEYCODE_PAGE_DOWN -> "PageDown"
            KeyEvent.KEYCODE_SHIFT_LEFT -> "ShiftLeft"; KeyEvent.KEYCODE_SHIFT_RIGHT -> "ShiftRight"
            KeyEvent.KEYCODE_PLUS, KeyEvent.KEYCODE_EQUALS, KeyEvent.KEYCODE_NUMPAD_ADD -> "ZoomIn"
            KeyEvent.KEYCODE_MINUS, KeyEvent.KEYCODE_NUMPAD_SUBTRACT -> "ZoomOut"
            else -> return false
        }
        sendInput(buildJsonObject { put("type", "key"); put("key", name); put("pressed", pressed) }, event.eventTime.toDouble())
        return true
    }

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean = key(code, true, event) || super.onKeyDown(code,event)
    override fun onKeyUp(code: Int, event: KeyEvent): Boolean = key(code, false, event) || super.onKeyUp(code,event)

    override fun onGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.isFromSource(InputDevice.SOURCE_JOYSTICK) && event.actionMasked == MotionEvent.ACTION_MOVE) {
            if (padId != event.deviceId) padBoost = false
            padId = event.deviceId
            val axes = intArrayOf(MotionEvent.AXIS_X, MotionEvent.AXIS_Y, MotionEvent.AXIS_Z, MotionEvent.AXIS_RZ)
            padAxes = FloatArray(4) { event.getAxisValue(axes[it]).takeIf(Float::isFinite)?.coerceIn(-1f, 1f) ?: 0f }
            sendPad()
            return true
        }
        return super.onGenericMotionEvent(event)
    }

    private fun cancelControls() {
        cancelHold()
        padId = -1; padBoost = false; padAxes = FloatArray(4)
        sendInput(buildJsonObject { put("type", "cancel") })
    }

    override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
        super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
        if (!gainFocus) cancelControls()
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (!hasWindowFocus) cancelControls()
    }

    override fun performClick(): Boolean { super.performClick(); return true }
    private fun cancelHold() { hold?.let(main::removeCallbacks); hold = null; down = null }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        generation.incrementAndGet()
        cancelHold()
        if (!closed) drain { detach() }
    }

    private fun detach() {
        scheduled?.let(worker::removeCallbacks); scheduled = null; queued = false
        try { renderer?.detach() } finally { attached = -1 }
    }

    // Holder callbacks must stop drawing before they return the window to the platform.
    private fun drain(action: () -> Unit) {
        val done = CountDownLatch(1)
        if (!worker.post { try { guarded(action) } finally { done.countDown() } }) return
        var interrupted = false
        while (true) { try { done.await(); break } catch (_: InterruptedException) { interrupted = true } }
        if (interrupted) Thread.currentThread().interrupt()
    }

    override fun close() {
        if (closed) return
        closed = true
        generation.incrementAndGet()
        cancelHold()
        holder.removeCallback(this)
        drain { try { detach() } finally { renderer?.close(); renderer = null } }
        thread.quitSafely()
    }
}
