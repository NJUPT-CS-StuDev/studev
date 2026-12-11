package top.hicancan.studev.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.view.View
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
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

private fun trustedPage(url: String, main: Boolean = true) = worldNavigationAllowed(BuildConfig.WORLD_ORIGIN, url, main)

private const val capabilityProbe = """(() => [
    globalThis.crossOriginIsolated === true,
    typeof SharedArrayBuffer === 'function',
    typeof WebAssembly === 'object' && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function'
])()"""

// Old full-screen browser builds omit a mobile viewport. Their canvas can expand the
// layout viewport to a desktop width: input and pixels then cover different surfaces.
// Do not override responsive builds, including the website's own /world/ when it sets a viewport.
private const val mobileViewportFallback = """(() => {
    if (!document.head || document.querySelector('meta[name="viewport" i]')) return;
    const meta = document.createElement('meta');
    meta.name = 'viewport'; meta.content = 'width=device-width, initial-scale=1'; document.head.append(meta);
    const viewport = window.visualViewport; if (!viewport) return;
    const style = document.createElement('style'); document.head.append(style);
    const fit = () => {
        if ([...document.querySelectorAll('meta[name="viewport" i]')].some(x => x !== meta)) {
            viewport.removeEventListener('resize', fit); meta.remove(); style.remove(); return;
        }
        const h = viewport.height;
        if (h > 0) {
            const next = 'html{overflow:clip}html,body{height:' + h + 'px!important}';
            if (style.textContent !== next) {
                style.textContent = next;
                requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
            }
        }
    };
    viewport.addEventListener('resize', fit); fit();
})()"""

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
    val canIsolate = remember(provider, retry) {
        provider != null && runCatching {
            WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST)
        }.getOrDefault(false)
    }
    // A provider without origin isolation cannot run the game, even if the page is online.
    // Show the update action offline too; do not create a WebView just to observe a network error.
    val display = if (!canIsolate) WorldPage.Unavailable else page
    var history by remember { mutableStateOf(false) }
    var foreground by remember { mutableStateOf(false) }
    val shown = foreground && active
    val latestShown by rememberUpdatedState(shown)
    LifecycleResumeEffect(Unit) {
        foreground = true
        onPauseOrDispose { foreground = false }
    }
    BackHandler(enabled = active && page == WorldPage.Ready && history) { browser?.goBack() }
    Box(if (active) Modifier.fillMaxSize().background(Ink.paper).statusBarsPadding() else Modifier.size(0.dp)) {
        LaunchedEffect(shown) { if (shown && discarded) discarded = false }
        if (canIsolate && (shown || browser != null) && !discarded && page != WorldPage.Failed && page != WorldPage.Unavailable) key(retry) {
            AndroidView(modifier = Modifier.fillMaxSize().testTag("world-game-view"), factory = { context ->
                WebView(context).apply {
                    browser = this
                    // Never extend this exception to the account or third-party pages.
                    WebViewCompat.setProfile(this, "CampusWorld")
                    WebViewCompat.getProfile(this).setCrossOriginIsolatedAllowlist(setOf(BuildConfig.WORLD_ORIGIN))
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    isFocusableInTouchMode = true
                    webViewClient = object : WebViewClient() {
                        var epoch = 0
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                            !trustedPage(request.url.toString(), request.isForMainFrame)
                        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                            epoch++
                            if (!trustedPage(url)) { view.stopLoading(); page = WorldPage.Failed; return }
                            page = WorldPage.Loading
                        }
                        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) { history = view.canGoBack() }
                        override fun onReceivedError(view: WebView, req: WebResourceRequest, error: WebResourceError) {
                            if (req.isForMainFrame) { epoch++; page = WorldPage.Failed }
                        }
                        override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, error: WebResourceResponse) {
                            if (req.isForMainFrame) { epoch++; page = WorldPage.Failed }
                        }
                        override fun onPageFinished(view: WebView, url: String) {
                            if (browser !== view || page == WorldPage.Failed || !trustedPage(url)) return
                            val current = epoch
                            view.evaluateJavascript(capabilityProbe) { flags ->
                                if (browser === view && current == epoch && view.url == url) {
                                    page = if (flags == "[true,true,true]") WorldPage.Ready else WorldPage.Unavailable
                                    if (page == WorldPage.Ready) view.evaluateJavascript(mobileViewportFallback, null)
                                    if (BuildConfig.DEBUG) android.util.Log.i("WorldGame", "capabilities=$flags")
                                }
                            }
                        }
                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                            if (browser === view) { crashed = view; history = false; page = WorldPage.Failed }
                            return true
                        }
                    }
                    loadUrl(BuildConfig.WORLD_URL)
                }
            }, onRelease = { view ->
                if (browser === view) browser = null
                if (crashed !== view) view.stopLoading()
                view.destroy()
                if (crashed === view) crashed = null
            }, update = { view ->
                // No global pauseTimers(): that would freeze unrelated account WebViews.
                view.visibility = if (shown && page == WorldPage.Ready) View.VISIBLE else View.INVISIBLE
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
                        history = false; discarded = true; page = WorldPage.Loading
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
            if (display == WorldPage.Unavailable && !canIsolate) TextAction(WorldCopy.updateWebView, {
                openWorldProviderListing { url ->
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    if (url.startsWith("market:")) intent.setPackage("com.android.vending")
                    try { context.startActivity(intent); true }
                    catch (_: ActivityNotFoundException) { false }
                    catch (_: SecurityException) { false }
                }
            })
            if (display != WorldPage.Loading) TextAction(WorldCopy.retry, { page = WorldPage.Loading; history = false; retry++ })
        }
    }
}
