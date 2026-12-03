package top.hicancan.studev.map

import android.content.Context
import android.content.res.AssetManager
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import twinview.PresentedFrame
import twinview.TwinRenderer
import twinview.TwinSurfaceHandle
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

/** For the embedded first-frame check; the slice passed to Rust stays inside this APK asset. */
internal class TwinAssetSource(
    private val assets: AssetManager,
    private val path: String,
    private val time: String,
) {
    fun open(): TwinRenderer {
        fun text(name: String) = assets.open("$path/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }
        val manifest = text("manifest.json")
        val camera = text("camera.json")
        return assets.openFd("$path/twin.pack").use { fd ->
            require(fd.startOffset >= 0 && fd.length > 0) { "The campus scene must be a stored asset." }
            TwinRenderer.openAsset(
                manifest, fd.parcelFileDescriptor.fd, fd.startOffset.toULong(),
                fd.length.toULong(), camera, time,
            )
        }
    }
}

@Composable
internal fun TwinSurface(
    source: TwinAssetSource,
    onFirstFrame: (PresentedFrame) -> Unit,
    onFailure: (Throwable) -> Unit,
    modifier: Modifier = Modifier,
) {
    val first by rememberUpdatedState(onFirstFrame)
    val failure by rememberUpdatedState(onFailure)
    AndroidView(
        factory = { TwinSurfaceView(it, source, { first(it) }, { failure(it) }) },
        modifier = modifier,
        onReset = null,
        onRelease = TwinSurfaceView::close,
    )
}

/** Balances holder lifetime on the UI thread with exclusive GPU ownership on a worker. */
internal class TwinSurfaceView(
    context: Context,
    private val source: TwinAssetSource,
    private val onFirstFrame: (PresentedFrame) -> Unit,
    private val onFailure: (Throwable) -> Unit,
) : SurfaceView(context), SurfaceHolder.Callback, AutoCloseable {

    private val renderThread = HandlerThread("twinview-render").also { it.start() }
    private val worker = Handler(renderThread.looper)
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    private val ticket = AtomicInteger()
    private var native: TwinRenderer? = null // render thread only
    private var attached = -1
    @Volatile private var closed = false

    init { holder.addCallback(this) }

    override fun surfaceCreated(holder: SurfaceHolder) { generation.incrementAndGet() }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (closed || width <= 0 || height <= 0) return
        val current = generation.get()
        val request = ticket.incrementAndGet()
        val token = try { TwinSurfaceHandle.acquire(holder.surface) } catch (error: LinkageError) {
            onFailure(error)
            return
        }
        if (token == 0L) {
            onFailure(IllegalStateException("Could not retain the campus rendering surface."))
            return
        }
        val queued = worker.post {
            try {
                if (!valid(current, request)) return@post
                val renderer = native ?: source.open().also { native = it }
                if (!valid(current, request)) return@post
                if (attached != current) {
                    renderer.attach(token.toULong(), width.toUInt(), height.toUInt())
                    attached = current
                } else {
                    renderer.resize(width.toUInt(), height.toUInt())
                }
                draw(current, request, retries = 0)
            } catch (error: Exception) {
                fail(current, request, error)
            } catch (error: LinkageError) {
                fail(current, request, error)
            } finally {
                // No-op once attach consumed it; closes abandoned callbacks.
                TwinSurfaceHandle.release(token)
            }
        }
        if (!queued) TwinSurfaceHandle.release(token)
    }

    private fun valid(current: Int, request: Int) = !closed && generation.get() == current && ticket.get() == request

    private fun draw(current: Int, request: Int, retries: Int) {
        if (!valid(current, request)) return
        val frame = try { native?.drawFrame() } catch (error: Exception) {
            fail(current, request, error)
            return
        }
        if (frame?.first == true) {
            main.post { if (!closed && generation.get() == current) onFirstFrame(frame) }
        }
        when {
            frame == null && retries < 12 -> worker.postDelayed({ draw(current, request, retries + 1) }, 32)
            frame == null -> fail(current, request, IllegalStateException("No campus frame reached the Android surface."))
            frame.moreVisible -> worker.postDelayed({ draw(current, request, 0) }, 24)
        }
    }

    private fun fail(current: Int, request: Int, failure: Throwable) {
        main.post { if (valid(current, request)) onFailure(failure) }
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        generation.incrementAndGet()
        if (!closed) afterRenderThread { detach() }
    }

    private fun detach() {
        try { native?.detach() } finally { attached = -1 }
    }

    // SurfaceHolder requires drawing to stop before returning from surfaceDestroyed.
    private fun afterRenderThread(action: () -> Unit) {
        val done = CountDownLatch(1)
        if (!worker.post {
                try { action() } catch (error: Exception) {
                    main.post { if (!closed) onFailure(error) }
                } finally { done.countDown() }
            }) return
        var interrupted = false
        while (true) {
            try { done.await(); break } catch (_: InterruptedException) { interrupted = true }
        }
        if (interrupted) Thread.currentThread().interrupt()
    }

    override fun close() {
        if (closed) return
        closed = true
        generation.incrementAndGet()
        holder.removeCallback(this)
        afterRenderThread {
            try { detach() } finally {
                native?.close()
                native = null
            }
        }
        renderThread.quitSafely()
    }
}
