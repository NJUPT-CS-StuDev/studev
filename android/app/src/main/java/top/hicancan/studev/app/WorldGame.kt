package top.hicancan.studev.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams
import android.webkit.*
import androidx.core.view.doOnPreDraw
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import top.hicancan.studev.BuildConfig
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

private enum class WorldPage { Loading, Ready, Unavailable, Failed }

private val worldDocument = java.net.URI(BuildConfig.WORLD_URL).rawPath
private val nextWorld = worldDocument == "/world/next/"
private fun trustedPage(url: String, main: Boolean = true) =
    worldNavigationAllowed(BuildConfig.WORLD_ORIGIN, url, main, worldDocument)
// Keep in step with NextWorldProbe in Windows. The page sets data-eye after rendering.
private const val nextProbe = """(() => {
    if (globalThis.isSecureContext !== true) return 'unsupported';
    const world = document.querySelector('[data-world-next]');
    const canvas = world?.querySelector('canvas');
    const status = world?.querySelector('[data-status]');
    if (!canvas || !status) return 'failed';
    if (!status.hidden) return status.textContent === world.dataset.failure ? 'failed' : 'loading';
    const eye = world.dataset.eye?.split(',');
    return canvas.width > 0 && canvas.height > 0 && eye?.length === 3 &&
        eye.every(value => value.trim() && Number.isFinite(Number(value))) ? 'ready' : 'loading';
})()"""
private const val previewWaitMs = 30_000L
private const val previewPollMs = 150L

private const val capabilityProbe = """(() => [
    globalThis.crossOriginIsolated === true,
    typeof SharedArrayBuffer === 'function',
    typeof WebAssembly === 'object' && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function'
])()"""

private class SizedWorldView(context: android.content.Context) : WebView(context) {
    private var started = false
    var acceptsInput = false

    override fun dispatchTouchEvent(event: MotionEvent): Boolean =
        acceptsInput && super.dispatchTouchEvent(event)

    fun loadWhenVisible() {
        if (started) return
        // Wait for a real, attached layout rather than letting WebView create its
        // first document in the zero-size AndroidView factory or while invisible.
        doOnPreDraw {
            if (!started && isAttachedToWindow && isShown && windowVisibility == View.VISIBLE &&
                width > 0 && height > 0) {
                started = true
                loadUrl(BuildConfig.WORLD_URL)
            }
        }
    }
}

private fun WebView.notifyWorld(active: Boolean, done: ((String) -> Unit)? = null) {
    // Only cancel the deactivation event after all game execution (including workers) has stopped.
    // A plain notification listener is not an acknowledgement and cannot retain a hidden game.
    val script = """(() => { if (!$active) { document.exitPointerLock?.(); document.activeElement?.blur?.(); }
        return !window.dispatchEvent(new CustomEvent('studev:world-visibility', {cancelable:true,detail:{active:$active}})); })()"""
    evaluateJavascript(script, done)
}

/** The page only receives browser input and a visibility event; it has no native app bridge. */
@SuppressLint("SetJavaScriptEnabled")
@Composable internal fun WorldGame(active: Boolean) {
    var page by remember { mutableStateOf(WorldPage.Loading) }
    var browser by remember { mutableStateOf<WebView?>(null) }
    var discarded by remember { mutableStateOf(false) }
    var crashed by remember { mutableStateOf<WebView?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    val context = LocalContext.current
    val provider = remember(context, retry) { runCatching { WebViewCompat.getCurrentWebViewPackage(context) }.getOrNull() }
    val hasWorldProfile = remember(provider, retry) {
        provider != null && runCatching {
            WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) &&
                (nextWorld || WebViewFeature.isFeatureSupported(WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST))
        }.getOrDefault(false)
    }
    // Both worlds keep a separate storage profile; only the voxel world needs origin isolation.
    // Show the update action offline too; do not create a WebView just to observe a network error.
    val display = if (!hasWorldProfile) WorldPage.Unavailable else page
    var foreground by remember { mutableStateOf(false) }
    val shown = foreground && active
    val latestShown by rememberUpdatedState(shown)
    LifecycleResumeEffect(Unit) {
        foreground = true
        onPauseOrDispose { foreground = false }
    }
    // Keep a retained document measured at the same size while switching modes.
    // Its WebView is invisible and absent from accessibility when not selected.
    Box(Modifier.fillMaxSize().then(if (active) Modifier.background(Ink.paper) else Modifier)) {
        LaunchedEffect(shown) { if (shown && discarded) discarded = false }
        if (hasWorldProfile && (shown || browser != null) && !discarded && page != WorldPage.Failed && page != WorldPage.Unavailable) key(retry) {
            AndroidView(modifier = Modifier.fillMaxSize().then(
                if (shown && page == WorldPage.Ready) Modifier.testTag("world-game-view") else Modifier.clearAndSetSemantics { }
            ), factory = { context ->
                SizedWorldView(context).apply {
                    // AndroidView's Compose bounds do not set the child's layout params.
                    // WebView treats a WRAP_CONTENT height as a zero-height layout viewport.
                    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
                    browser = this
                    // Never extend this exception to the account or third-party pages.
                    WebViewCompat.setProfile(this, if (nextWorld) "CampusWorldNext" else "CampusWorld")
                    if (!nextWorld)
                        WebViewCompat.getProfile(this).setCrossOriginIsolatedAllowlist(setOf(BuildConfig.WORLD_ORIGIN))
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    isFocusableInTouchMode = true
                    webViewClient = object : WebViewClient() {
                        var epoch = 0
                        var probingEpoch = -1
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                            !trustedPage(request.url.toString(), request.isForMainFrame)
                        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                            epoch++
                            if (!trustedPage(url)) { view.stopLoading(); page = WorldPage.Failed; return }
                            page = WorldPage.Loading
                            if (nextWorld) {
                                val current = epoch
                                // Also bound a load whose document or JS callback never finishes.
                                view.postDelayed({
                                    if (browser === view && current == epoch && page == WorldPage.Loading)
                                        page = WorldPage.Failed
                                }, previewWaitMs)
                            }
                        }
                        override fun onReceivedError(view: WebView, req: WebResourceRequest, error: WebResourceError) {
                            if (req.isForMainFrame) { epoch++; page = WorldPage.Failed }
                        }
                        override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, error: WebResourceResponse) {
                            if (req.isForMainFrame) { epoch++; page = WorldPage.Failed }
                        }
                        override fun onPageFinished(view: WebView, url: String) {
                            if (browser !== view || page == WorldPage.Failed || !trustedPage(url)) return
                            val current = epoch
                            fun currentDocument() = browser === view && current == epoch && view.url == url
                            if (!nextWorld) {
                                view.evaluateJavascript(capabilityProbe) { flags ->
                                    if (currentDocument()) {
                                        page = if (flags == "[true,true,true]") WorldPage.Ready else WorldPage.Unavailable
                                        if (BuildConfig.DEBUG) android.util.Log.i("WorldGame", "capabilities=$flags")
                                    }
                                }
                                return
                            }
                            if (probingEpoch == current) return
                            probingEpoch = current
                            fun poll() {
                                if (!currentDocument() || page != WorldPage.Loading) return
                                view.evaluateJavascript(nextProbe) { phase ->
                                    if (currentDocument() && page == WorldPage.Loading) {
                                        when (phase) {
                                            "\"ready\"" -> page = WorldPage.Ready
                                            "\"unsupported\"" -> page = WorldPage.Unavailable
                                            "\"loading\"" -> view.postDelayed({ poll() }, previewPollMs)
                                            else -> page = WorldPage.Failed
                                        }
                                    }
                                }
                            }
                            poll()
                        }
                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                            if (browser === view) { crashed = view; page = WorldPage.Failed }
                            return true
                        }
                    }
                }
            }, onRelease = { view ->
                if (browser === view) browser = null
                if (crashed !== view) view.stopLoading()
                view.destroy()
                if (crashed === view) crashed = null
            }, update = { view ->
                // No global pauseTimers(): that would freeze unrelated account WebViews.
                // The Compose loading overlay covers a real visible viewport; don't
                // hand Chromium an invisible first layout.
                view.visibility = if (shown) View.VISIBLE else View.INVISIBLE
                view.acceptsInput = shown && page == WorldPage.Ready
                view.importantForAccessibility = if (view.acceptsInput)
                    View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                if (shown) view.loadWhenVisible()
            })
        }
        LaunchedEffect(browser, shown, page) {
            val view = browser ?: return@LaunchedEffect
            if (page != WorldPage.Loading && page != WorldPage.Ready) return@LaunchedEffect
            if (shown) {
                view.onResume()
                if (page == WorldPage.Ready) view.notifyWorld(true)
            } else {
                view.clearFocus()
                val stopped = page == WorldPage.Ready && withTimeoutOrNull(250L) {
                    suspendCancellableCoroutine<Boolean> { reply ->
                        view.notifyWorld(false) { result -> if (reply.isActive) reply.resume(result == "true") }
                    }
                } == true
                if (browser === view && !latestShown) {
                    if (stopped) view.onPause() else {
                        // WebView.onPause alone cannot suspend WASM workers. Release the document;
                        // re-entry reloads the same storage profile; never pause other WebViews.
                        discarded = true; page = WorldPage.Loading
                    }
                }
            }
        }
        if (active && display != WorldPage.Ready) Column(Modifier.fillMaxSize().background(Ink.paper).padding(24.dp),
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Plain(when (display) {
                WorldPage.Loading -> WorldCopy.loading
                WorldPage.Unavailable -> WorldCopy.unsupported
                else -> WorldCopy.loadError
            })
            if (display == WorldPage.Unavailable && !hasWorldProfile) TextAction(WorldCopy.updateWebView, {
                openWorldProviderListing { url ->
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    if (url.startsWith("market:")) intent.setPackage("com.android.vending")
                    try { context.startActivity(intent); true }
                    catch (_: ActivityNotFoundException) { false }
                    catch (_: SecurityException) { false }
                }
            })
            if (display != WorldPage.Loading) TextAction(WorldCopy.retry, { page = WorldPage.Loading; retry++ })
        }
    }
}
