package cn.studev.navigation

import android.view.KeyEvent
import androidx.activity.compose.setContent
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import dev.linen.ui.Chip
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class RouteDetailsTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun closeAndSystemBackDismissOnlyTheStepsAndPreserveTheRoute() {
        val device = InstrumentationRegistry.getInstrumentation()
        val rows = device.context.assets.open("data/navigation.json").bufferedReader().use {
            Json.parseToJsonElement(it.readText()).jsonObject.getValue("rows").jsonArray
        }
        val route = rows.asSequence().flatMap { it.jsonObject.getValue("routes").jsonArray }
            .map { WayfindProtocol.json.decodeFromJsonElement<CampusRoute>(it.jsonObject.getValue("route")) }
            .first { it.maneuvers.size > 5 }
        var closes = 0
        app.runOnUiThread {
            app.activity.setContent {
                var visible by remember { mutableStateOf(false) }
                StuDevTheme {
                    Chip("查看路线", { visible = true })
                    if (visible) RouteDetails(route, "起点", "终点") { visible = false; closes++ }
                }
            }
        }
        repeat(2) { round ->
            app.onNodeWithText("查看路线").performClick()
            app.onNodeWithText("起点 → 终点").assertIsDisplayed()
            val last = visibleRouteText(route.maneuvers.last().instruction)
            app.onNodeWithTag("route-steps-list").performScrollToNode(hasText(last))
            app.onAllNodesWithText(last)[0].assertIsDisplayed()
            if (round == 0) device.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            else app.onNodeWithContentDescription("关闭路线详情").performClick()
            app.waitUntil(5_000) { app.onAllNodesWithTag("route-steps").fetchSemanticsNodes().isEmpty() }
            app.onNodeWithText("查看路线").assertIsDisplayed()
            app.runOnIdle { assertEquals(round + 1, closes) }
        }
    }
}
