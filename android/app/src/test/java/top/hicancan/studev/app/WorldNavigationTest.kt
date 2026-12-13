package top.hicancan.studev.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WorldNavigationTest {
    private val origin = "https://studev.cn"
    @Test fun trustedGameAndEmbedQueryStayInsideTheSameOrigin() {
        for (s in listOf("/world", "/world/", "/world/?embed=app", "/world/?embed=app&go&packs=campus#menu"))
            assertTrue(worldNavigationAllowed(origin, origin + s, true))
        assertTrue(worldNavigationAllowed(origin, "https://STUDEV.cn:443/world/", true))
        assertTrue(worldNavigationAllowed("http://127.0.0.1:38932", "http://127.0.0.1:38932/world/", true))
    }
    @Test fun topNavigationDoesNotOpenOtherRoutesOrSites() {
        for (s in listOf("https://studev.cn/world/credits?embed=app", "https://studev.cn/account/", "https://studev.cn.evil.test/world/?embed=app",
            "http://studev.cn/world/", "https://studev.cn:8443/world/", "https://other@studev.cn/world/",
            "https://studev.cn/world%2f", "file:///world/", "intent://studev.cn/world/"))
            assertFalse(s, worldNavigationAllowed(origin, s, true))
    }
    @Test fun previewAdmitsExactlyItsOwnTopLevelDocument() {
        val next = "/world/next/"
        assertTrue(worldNavigationAllowed(origin, "$origin/world/next/?embed=app&shell=android", true, next))
        assertTrue(worldNavigationAllowed(origin, "$origin/world/next", true, next))
        assertFalse(worldNavigationAllowed(origin, "$origin/world/next/", true))
        for (url in listOf("$origin/world/", "$origin/world/next/probe/", "$origin/world/x/../next/",
            "$origin/world/%6eext/", "https://studev.cn.evil.test/world/next/", "http://studev.cn/world/next/"))
            assertFalse(url, worldNavigationAllowed(origin, url, true, next))
    }
    @Test fun updateStopsAfterAnInstalledStoreOpens() {
        val attempts = mutableListOf<String>()
        assertTrue(openWorldProviderListing { attempts.add(it) })
        org.junit.Assert.assertEquals(listOf("market://details?id=com.google.android.webview"), attempts)
    }
    @Test fun missingStoreUsesTheOfficialListingOnce() {
        val attempts = mutableListOf<String>()
        assertTrue(openWorldProviderListing { attempts.add(it); it.startsWith("https:") })
        org.junit.Assert.assertEquals(listOf("market://details?id=com.google.android.webview",
            "https://play.google.com/store/apps/details?id=com.google.android.webview"), attempts)
        assertFalse(openWorldProviderListing { false })
    }
    @Test fun framesStayInTheGameDirectory() {
        assertTrue(worldNavigationAllowed(origin, "$origin/world/subframe.html", false))
        for (s in listOf("/world/../account", "/world/%2e%2e/account", "/map/"))
            assertFalse(worldNavigationAllowed(origin, origin + s, false))
    }
}
