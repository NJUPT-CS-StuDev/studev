package cn.studev.app

import cn.studev.design.WorldCopy
import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import cn.studev.BuildConfig
import cn.studev.MainActivity

/** Tests the real shell. A provider with no JSPI must still offer a working native exit. */
class WorldImmersionTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private val initialOrientation by lazy { compose.runOnUiThread { compose.activity.requestedOrientation } }
    private val initialLayout by lazy { compose.runOnUiThread { compose.activity.resources.configuration.orientation } }

    private fun expectWindow(playing: Boolean) {
        val orientation = if (playing) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else initialOrientation
        val layout = if (playing) android.content.res.Configuration.ORIENTATION_LANDSCAPE else initialLayout
        compose.waitUntil(15_000) {
            compose.runOnUiThread {
                val activity = compose.activity
                val insets = ViewCompat.getRootWindowInsets(activity.window.decorView)
                activity.requestedOrientation == orientation && activity.resources.configuration.orientation == layout &&
                    activity.lifecycle.currentState == androidx.lifecycle.Lifecycle.State.RESUMED && activity.hasWindowFocus() &&
                    insets != null &&
                    insets.isVisible(WindowInsetsCompat.Type.statusBars()) == !playing &&
                    insets.isVisible(WindowInsetsCompat.Type.navigationBars()) == !playing
            }
        }
    }

    private fun enterBlocks() {
        compose.waitUntil(15_000) { compose.onAllNodesWithTag("world-views").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("world-views").performClick()
        compose.onNodeWithText(WorldCopy.game).performClick()
    }

    @Test fun mapAndSystemBackRestoreTheShellAfterPlaying() {
        compose.onNodeWithTag("tab-map").performClick()
        expectWindow(false)
        compose.onNodeWithTag("world-game-viewport").assertDoesNotExist()
        enterBlocks()
        expectWindow(true)
        compose.onNodeWithTag("tab-timetable").assertDoesNotExist()
        val map = compose.onNodeWithTag("world-game-to-map").assertIsDisplayed()
        val viewport = compose.onNodeWithTag("world-game-viewport").assertIsDisplayed()
        val mapBounds = map.getUnclippedBoundsInRoot()
        val gameBounds = viewport.getUnclippedBoundsInRoot()
        assertTrue("The map action must float in the top-start corner",
            mapBounds.right - mapBounds.left <= 88.dp &&
                mapBounds.top >= gameBounds.top && mapBounds.bottom < (gameBounds.top + gameBounds.bottom) / 2f &&
                mapBounds.left >= gameBounds.left && mapBounds.right < (gameBounds.left + gameBounds.right) / 2f)
        map.performClick()
        expectWindow(false)
        compose.onNodeWithTag("tab-map").assertIsSelected()
        enterBlocks()
        expectWindow(true)
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        expectWindow(false)
        compose.onNodeWithTag("world-game-to-map").assertDoesNotExist()
        compose.onNodeWithTag("tab-map").assertIsSelected()
    }

    @Test fun deepLinkChangingTabsReleasesTheGameWindow() {
        compose.onNodeWithTag("tab-map").performClick()
        expectWindow(false)
        compose.onNodeWithTag("world-game-viewport").assertDoesNotExist()
        enterBlocks()
        expectWindow(true)
        compose.runOnUiThread {
            val activity = compose.activity
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${BuildConfig.SITE_ORIGIN}/search/"))
                .setClass(activity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        expectWindow(false)
        compose.onNodeWithTag("tab-search").assertIsSelected()
        compose.onNodeWithTag("world-game-to-map").assertDoesNotExist()
    }
}
