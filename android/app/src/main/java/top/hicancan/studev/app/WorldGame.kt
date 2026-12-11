package top.hicancan.studev.app

import android.annotation.SuppressLint
import android.net.Uri
import android.view.View
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import top.hicancan.studev.BuildConfig

private enum class WorldPage { Loading, Ready, Unavailable, Failed }

private fun trustedPage(uri: Uri): Boolean {
    val origin = Uri.parse(BuildConfig.WORLD_ORIGIN)
    return uri.userInfo == null && uri.scheme == origin.scheme && uri.host == origin.host &&
        uri.port == origin.port && (uri.encodedPath == "/world" || uri.encodedPath.orEmpty().startsWith("/world/"))
}

private const val capabilityProbe = """(() => [
    globalThis.crossOriginIsolated === true,
    typeof SharedArrayBuffer === 'function',
    typeof WebAssembly === 'object' && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function'
])()"""

private fun WebView.notifyWorld(active: Boolean) {
    val script = """(() => { if (!$active) { document.exitPointerLock?.(); document.activeElement?.blur?.(); }
        window.dispatchEvent(new CustomEvent('studev:world-visibility', {detail:{active:$active}})); })()"""
    evaluateJavascript(script, null)
}

/** The page only receives browser input and a visibility event; it has no native app bridge. */
@SuppressLint("SetJavaScriptEnabled")
@Composable internal fun WorldGame(active: Boolean) {
    var page by remember { mutableStateOf(WorldPage.Loading) }
    var browser by remember { mutableStateOf<WebView?>(null) }
    var retry by remember { mutableIntStateOf(0) }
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
        key(retry) {
            AndroidView(modifier = Modifier.fillMaxSize().testTag("world-game-view"), factory = { context ->
                WebView(context).apply {
                    browser = this
                    if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) &&
                        WebViewFeature.isFeatureSupported(WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST)) {
                        // Never extend this exception to the account or third-party pages.
                        WebViewCompat.setProfile(this, "CampusWorld")
                        WebViewCompat.getProfile(this).setCrossOriginIsolatedAllowlist(setOf(BuildConfig.WORLD_ORIGIN))
                    }
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    isFocusableInTouchMode = true
                    webViewClient = object : WebViewClient() {
                        var epoch = 0
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                            !trustedPage(request.url)
                        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                            epoch++
                            if (!trustedPage(Uri.parse(url))) { view.stopLoading(); page = WorldPage.Failed; return }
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
                            if (browser !== view || page == WorldPage.Failed || !trustedPage(Uri.parse(url))) return
                            val current = epoch
                            view.evaluateJavascript(capabilityProbe) { flags ->
                                if (browser === view && current == epoch && view.url == url) {
                                    page = if (flags == "[true,true,true]") WorldPage.Ready else WorldPage.Unavailable
                                    if (BuildConfig.DEBUG) android.util.Log.i("WorldGame", "capabilities=$flags")
                                    view.notifyWorld(latestShown && page == WorldPage.Ready)
                                }
                            }
                        }
                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                            page = WorldPage.Failed
                            browser = null
                            return true
                        }
                    }
                    loadUrl(BuildConfig.WORLD_URL)
                }
            }, onRelease = { view ->
                if (browser === view) browser = null
                view.stopLoading(); view.destroy()
            }, update = { view ->
                // No global pauseTimers(): that would freeze unrelated account WebViews.
                view.visibility = if (shown && page == WorldPage.Ready) View.VISIBLE else View.INVISIBLE
            })
        }
        LaunchedEffect(browser, shown, page) {
            val view = browser ?: return@LaunchedEffect
            if (shown && page in listOf(WorldPage.Ready, WorldPage.Loading)) {
                view.onResume()
                if (page == WorldPage.Ready) view.notifyWorld(true)
            } else {
                if (page == WorldPage.Ready) view.notifyWorld(false)
                view.clearFocus(); view.onPause()
            }
        }
        if (active && page != WorldPage.Ready) Column(Modifier.fillMaxSize().background(Ink.paper).padding(24.dp),
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Plain(when (page) {
                WorldPage.Loading -> WorldCopy.loading
                WorldPage.Unavailable -> WorldCopy.unsupported
                else -> WorldCopy.loadError
            })
            if (page != WorldPage.Loading) TextAction(WorldCopy.retry, { page = WorldPage.Loading; history = false; retry++ })
        }
    }
}
