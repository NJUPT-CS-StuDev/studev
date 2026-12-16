package cn.studev.app

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import cn.studev.BuildConfig
import cn.studev.MainActivity
import cn.studev.data.AcademicRepository
import cn.studev.design.WorldCopy
import cn.studev.navigation.NavigationRuntime
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** Deliver real links to the same retained map, just as opening a second shared address does. */
class MapLinkTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    private fun open(query: String) = app.runOnUiThread {
        val activity = app.activity
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${BuildConfig.SITE_ORIGIN}/map/?$query"))
            .setClass(activity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    private fun see(text: String) {
        app.waitUntil(30_000) { app.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
        app.onAllNodesWithText(text)[0].assertIsDisplayed()
    }

    @Test fun aNewPlaceReplacesThePreviewWithTheRequestedFloorAndTime() {
        val context = app.activity.applicationContext
        val repository = runBlocking { AcademicRepository.open(context) }
        val outside = runBlocking { LocalDate.parse(repository.rooms().weeks.last().end).plusYears(1) }
        val runtime = NavigationRuntime.get(context)
        val room = Uri.encode("仙林/教1-101")
        val building = Uri.encode("仙林/教1")
        fun preview(to: String) = open("from=$room&nav=${Uri.encode("仙林/$to")}")
        try {
            preview("教1-102")
            see("路线详情")
            preview("教1-201")
            see("教1-201")
            preview("教1-101")
            see("起点和终点相同")
            open("place=$building&f=1&t=${outside}T12:00")
            see("教1 1 层")
            see("12:00")
            see(WorldCopy.roomDayUnknown)
            app.onNodeWithText("起点和终点相同").assertDoesNotExist()
            app.onNodeWithTag("route-planner").assertDoesNotExist()
            assertFalse(runtime.state.value.open)
            open("place=$room&t=${outside}T13:45")
            see("13:45")
            see("教1-101")
            see(WorldCopy.roomDayUnknown)
            preview("教1-101")
            see("起点和终点相同")
            open("event=${Uri.encode("新活动")}&ll=118.9291,32.1124")
            see("新活动")
            assertFalse(runtime.state.value.open)
            open("place=$building&f=2&t=${outside}T14:00")
            see("教1 2 层")
            see("14:00")
            app.onNodeWithText("新活动").assertDoesNotExist()
        } finally {
            app.runOnUiThread { runtime.dismissPreview() }
        }
    }

    @Test fun replacingAnAddressDoesNotStopActiveGuidance() {
        val runtime = NavigationRuntime.get(app.activity.applicationContext)
        val from = Uri.encode("仙林/教1-101")
        val to = Uri.encode("仙林/教2-101")
        try {
            open("from=$from&nav=$to")
            see("路线详情")
            val route = requireNotNull(runtime.state.value.route)
            // Start the real guidance session without running GPS or a foreground service.
            runBlocking { runtime.begin(simulated = true) }
            app.onNodeWithTag("navigation-banner").assertIsDisplayed()
            open("place=${Uri.encode("仙林/教1")}&f=2")
            app.waitForIdle()
            assertTrue(runtime.state.value.active)
            assertSame(route, runtime.state.value.route)
            app.onNodeWithTag("navigation-banner").assertIsDisplayed()
        } finally {
            app.runOnUiThread { runtime.stop(close = true) }
        }
    }
}
