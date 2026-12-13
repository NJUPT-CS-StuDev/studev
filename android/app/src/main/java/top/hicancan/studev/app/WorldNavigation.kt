package top.hicancan.studev.app

import java.net.URI

/** Keep the top-level game on its designated document, regardless of presentation queries such as ?embed=app. Same-origin frames stay under /world/. */
internal fun worldNavigationAllowed(origin: String, destination: String, main: Boolean, document: String = "/world/"): Boolean = runCatching {
    val expected = URI(origin)
    val target = URI(destination)
    fun effectivePort(url: URI) = if (url.port != -1) url.port else if (url.scheme == "https") 443 else 80
    if (target.scheme != expected.scheme || !expected.host.equals(target.host, ignoreCase = true) ||
        target.rawUserInfo != null || effectivePort(target) != effectivePort(expected)) return false
    val path = target.rawPath.orEmpty()
    require(document == "/world/" || document == "/world/next/")
    path == document || path == document.removeSuffix("/") || (!main && path.startsWith("/world/") &&
        path.split('/').none { it == ".." || it == "." || '%' in it || '\\' in it })
}.getOrDefault(false)

/** User-initiated update: open an installed store, otherwise its official HTTPS listing; never install an APK. */
internal fun openWorldProviderListing(launch: (String) -> Boolean): Boolean =
    launch("market://details?id=com.google.android.webview") ||
        launch("https://play.google.com/store/apps/details?id=com.google.android.webview")
