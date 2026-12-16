package cn.studev.navigation

import androidx.activity.compose.setContent
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.BuildConfig
import cn.studev.MainActivity
import cn.studev.ai.Assistant
import cn.studev.ai.Situation
import cn.studev.ai.Steps
import cn.studev.ai.resourceLinks
import cn.studev.app.Route
import cn.studev.app.StuDevTheme
import cn.studev.data.AcademicRepository
import cn.studev.data.CampusPackage
import cn.studev.map.CampusMapController
import cn.studev.map.Routing
import cn.studev.world.CampusTools
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class PlaceRouteTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun namedPlacesAgreeFromAssistantLinkToPlannerAndRealRoomDoors() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val repo = AcademicRepository.open(context)
        val places = CampusPackage.load(context, repo).byId
        val doors = WayfindProtocol.roomTargets(repo.bytes("space/仙林/network.json").decodeToString())
        assertEquals(doors, places.values.filter { it.kind == "room" && Routing.accessId(it) == it.id }.map { it.id }.toSet())
        val runtime = NavigationRuntime.get(context)
        var floor: String? = null
        app.runOnUiThread {
            app.activity.setContent {
                val state by runtime.state.collectAsState()
                val controller = remember { CampusMapController() }
                StuDevTheme {
                    if (state.open) NavigationScreen(state, runtime, controller, false, {}, {}, places) { floor = it.id }
                }
            }
        }
        suspend fun planned(mode: String) = withTimeout(15_000) {
            runtime.state.first { it.open && it.mode == mode && !it.busy }.also { assertNull(it.error) }
        }
        try {
            CampusTools(context, { repo }, { null }, { emptyList() }, { error("memory") }, { error("task") }).use { tools ->
                tools.definitions = Assistant.load(context).toolsFor(Situation(null, null, "仙林", null))
                suspend fun checkPlan(from: String, to: String, mode: String, scope: String?): PlannerState {
                    val args = buildJsonObject { put("from", "仙林/$from"); put("to", "仙林/$to"); put("mode", mode) }
                    val result = tools.execute("route", args).jsonObject
                    assertEquals("$args $result", scope, result["scope"]?.jsonPrimitive?.content)
                    val step = Steps.of(listOf(Steps.Call("1", "route", args.toString())), mapOf("1" to result)).single().detail
                    val card = resourceLinks("route", result).single()
                    val link = Route()
                    assertTrue(link.open(card.href, BuildConfig.SITE_ORIGIN))
                    val plan = requireNotNull(link.mapRequest)
                    assertTrue(link.takeMapRequest(plan))
                    assertFalse(link.takeMapRequest(plan))
                    assertEquals("仙林/$from", plan.from)
                    assertEquals("仙林/$to", plan.nav)
                    assertEquals(mode, plan.mode)
                    app.runOnUiThread { runtime.open(places.getValue(plan.nav!!), places.getValue(plan.from!!), mode = plan.mode) }
                    val state = planned(mode)
                    if (scope == "within-building" || scope == "same-place") {
                        val local = requireNotNull(state.positionOnly)
                        assertTrue(state.routes.isEmpty())
                        assertTrue(listOf("distance_m", "duration_s", "arrival").none { it in result })
                        assertEquals(scope, local.scope)
                        assertEquals(local.steps, result.getValue("steps").jsonArray.map { it.jsonPrimitive.content })
                        val title = if (scope == "same-place") "起点和终点相同" else "同在教2"
                        assertTrue(step, step.endsWith(title))
                        assertTrue(card.title.startsWith("查看") && card.detail.startsWith(title))
                        app.onNodeWithText(if (from == to) "起点和终点相同" else title).assertIsDisplayed()
                        if (mode == "walk") app.onNodeWithText("骑行").assertDoesNotExist()
                        app.onNodeWithText("路线详情").assertDoesNotExist()
                        app.onNodeWithTag("route-card:0").assertDoesNotExist()
                    } else {
                        assertNull(state.positionOnly)
                        val route = requireNotNull(state.route)
                        assertTrue(route.distance_m > 0 && result.getValue("distance_m").jsonPrimitive.long > 0)
                        assertEquals(mode == "walk", route.maneuvers.last().room == true)
                        assertTrue(card.title.startsWith("导航到"))
                        if (scope == "to-entrance") assertTrue(step, step.endsWith("到教3入口"))
                        app.onNodeWithText("路线详情").assertIsDisplayed()
                    }
                    return state
                }
                checkPlan("南门", "南门", "walk", "same-place")
                checkPlan("教2-101", "教2-101", "walk", "within-building")
                app.onNodeWithText("1 层 · 教2-101").assertIsDisplayed()
                app.onNodeWithText("起点：1 层 · 教2-101").assertDoesNotExist()
                checkPlan("教2/2", "教2-201", "walk", "within-building")
                checkPlan("教2-100", "教2-201", "walk", "within-building")
                for (end in listOf("教2", "教2/2", "教2-100")) checkPlan("教2-101", end, "walk", "within-building")
                checkPlan("教2-101", "教2-201", "bike", "within-building")
                app.onNodeWithText("起点：1 层 · 教2-101").assertIsDisplayed()
                app.onNodeWithText("目的地：2 层 · 教2-201").assertIsDisplayed()
                app.onNodeWithText("查看楼层").performClick()
                app.runOnIdle { assertEquals("仙林/教2-201", floor) }
                app.onNodeWithText("步行").performClick()
                assertTrue(planned("walk").route!!.path.map { it.level }.distinct().size > 1)
                app.onNodeWithText("路线详情").assertIsDisplayed()
                checkPlan("教2-101", "教2-102", "walk", null)
                checkPlan("教2-101", "教2-201", "walk", null)
                checkPlan("教2", "教2-201", "walk", null)
                checkPlan("教2-101", "教3-101", "walk", null)
                checkPlan("教2-101", "教3-101", "bike", "to-entrance")
            }
            Unit
        } finally {
            app.runOnUiThread { runtime.stop(close = true) }
        }
    }
}
