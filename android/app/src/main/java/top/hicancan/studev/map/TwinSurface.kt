package top.hicancan.studev.map

import android.content.Context
import android.graphics.PointF
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewConfiguration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import top.hicancan.studev.BuildConfig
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

internal class SurfaceSource(private val files: TwinFiles, private val pose: MapPose,
    private val solar: Pair<Double, Double>) {
    fun open(): TwinRenderer = files.openPack().use { fd ->
        require(fd.startOffset >= 0 && fd.length > 0) { "校园地图包长度无效" }
        TwinRenderer.openAsset(files.manifest, fd.parcelFileDescriptor.fd, fd.startOffset.toULong(),
            fd.length.toULong(), encodeCamera(pose), solar.first, solar.second)
    }
}

@Composable
internal fun TwinSurface(source: SurfaceSource, onReady: (CampusSurfaceView) -> Unit,
    onFrame: (MapPose, Map<String, ScreenAnchor>, Double?) -> Unit,
    onGesture: () -> Unit, onClick: (PointF, MapHit?) -> Unit, onLongPress: (MapPoint) -> Unit,
    onFailure: (Throwable) -> Unit, modifier: Modifier = Modifier) {
    val ready by rememberUpdatedState(onReady)
    val frame by rememberUpdatedState(onFrame)
    val gesture by rememberUpdatedState(onGesture)
    val click by rememberUpdatedState(onClick)
    val hold by rememberUpdatedState(onLongPress)
    val failure by rememberUpdatedState(onFailure)
    AndroidView(
        factory = { context -> CampusSurfaceView(context, source, { ready(it) }, { a,b,c -> frame(a,b,c) },
            { gesture() }, { a,b -> click(a,b) }, { hold(it) }, { failure(it) }) },
        modifier = modifier, onReset = null, onRelease = CampusSurfaceView::close,
    )
}

/** Surface lifetime stays on the UI thread; only the worker touches the retained GPU/window. */
internal class CampusSurfaceView(context: Context, private val source: SurfaceSource,
    private val onReady: (CampusSurfaceView) -> Unit,
    private val onFrame: (MapPose, Map<String, ScreenAnchor>, Double?) -> Unit,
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

    init { holder.addCallback(this); isClickable = true; isLongClickable = true; isFocusable = true }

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
            onFrame(pose, projections, room)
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
                down = PointF(event.x, event.y)
                val id = token; val point = down!!
                hold = Runnable {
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
        val list = when (action) {
            MotionEvent.ACTION_CANCEL -> buildJsonArray { add(buildJsonObject { put("type", "cancel") }) }
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_MOVE,
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> buildJsonArray {
                for (i in 0 until event.pointerCount) {
                    val phase = when {
                        i != event.actionIndex || action == MotionEvent.ACTION_MOVE -> "move"
                        action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN -> "down"
                        else -> "up"
                    }
                    add(buildJsonObject {
                        put("type", "pointer"); put("id", event.getPointerId(i)); put("device", "touch"); put("phase", phase)
                        put("point", buildJsonArray { add(JsonPrimitive((event.getX(i) / density).toDouble())); add(JsonPrimitive((event.getY(i) / density).toDouble())) })
                        put("token", token)
                    })
                }
            }
            else -> return true
        }
        val time = event.eventTime.toDouble()
        update { it.inputEvents(list.toString(), time) }
        if (action == MotionEvent.ACTION_UP) performClick()
        return true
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
