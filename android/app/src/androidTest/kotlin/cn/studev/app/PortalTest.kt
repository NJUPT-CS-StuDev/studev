package cn.studev.app

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import cn.studev.map.PlaceSearchBar
import cn.studev.map.MapTimeControls
import cn.studev.world.Moment
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.data.AcademicRepository
import cn.studev.design.OrderingCopy
import cn.studev.knowledge.KnowledgeScreen
import cn.studev.me.PersonalSettings
import cn.studev.me.PrimaryTabs
import cn.studev.search.SearchScreen
import cn.studev.search.Pages
import cn.studev.search.RoomsBrowse
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class PortalTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()
    private fun show(width: Int, height: Int = 640, content: @Composable () -> Unit) {
        app.runOnUiThread { app.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(width.dp, height.dp)) then
                DeviceConfigurationOverride.FontScale(2f)) { StuDevTheme { content() } }
        } }
    }
    private fun text(value: String) = app.onNodeWithText(value)
    private fun waitFor(label: String) = app.waitUntil(20_000) {
        app.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty()
    }
    private fun role(value: Role) = SemanticsMatcher.expectValue(SemanticsProperties.Role, value)

    @Test fun updateRemainsReadableOnANarrowScreen() {
        show(240) { AppRequired(AppRelease("cn.studev", "6.1.0", 120)) }
        for (label in listOf("请更新到 6.1.0", "下载 6.1.0"))
            app.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertFullLabel(label)
    }

    @Test fun shortMapPanelKeepsClockAndDayControlsReachable() {
        val route = Route()
        val now = Moment(LocalDate.of(2026, 12, 17), 635)
        var closed = false
        show(240, height = 110) {
            MapTimeControls(route, AcademicState(), route.moment?.let { Moment(it.first, it.second) } ?: now, now) {
                closed = true
            }
        }
        text("10:35").assertFullLabel("10:35")
        text("10:35").performClick()
        app.onNodeWithContentDescription("后一天").performScrollTo().performClick()
        app.runOnIdle { assertEquals(now.date.plusDays(1) to now.min, route.moment) }
        text("完成").performScrollTo().performClick()
        text("现在").assertIsDisplayed().performClick()
        app.onNodeWithContentDescription("关闭面板").assertIsDisplayed().performClick()
        app.runOnIdle { assertTrue(closed); assertNull(route.moment) }
    }

    @Test fun roomsNeverReportUnknownTimesAsFree() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val route = Route().apply { rooms(LocalDate.of(2099, 12, 31) to 480) }
        var state by mutableStateOf(AcademicState(error = "教室数据读取失败"))
        val offline = runBlocking {
            val repo = AcademicRepository.bundled(ctx).stored
            AcademicState(repository = repo, rooms = repo.rooms(), periods = repo.periods(), busy = false)
        }
        show(240) { RoomsBrowse(state, route) { state = offline } }
        text("重试").performClick()
        app.onNodeWithContentDescription("节次").assertExists()
        app.onNodeWithText("08:00", useUnmergedTree = true).assertFullLabel("08:00")
        for (day in listOf("前一天", "后一天")) app.onNodeWithContentDescription(day).assertIsDisplayed().assertWidthIsAtLeast(44.dp)
        text("现在").assertIsDisplayed()
        app.onNode(role(Role.RadioButton) and hasText("全部教室")).performScrollTo().performClick().assertIsSelected()
        app.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("暂时无法读取教室安排"))
        text("重试").performClick()
        waitFor("暂时无法读取教室安排")
        app.onAllNodesWithText("间空闲", substring = true).assertCountEquals(0)
        app.onNodeWithContentDescription("教学楼").assertDoesNotExist()
    }

    @Test fun mapSearchLeavesTheMapAvailableWithLargeText() {
        var campuses = 0
        var searches = 0
        show(240) {
            PlaceSearchBar(Modifier.padding(start = 12.dp, end = 68.dp), { campuses++ }) { searches++ }
        }
        for (label in listOf("仙林", "搜索")) {
            app.onNodeWithText(label, useUnmergedTree = true).assertFullLabel(label)
            val button = app.onNode(hasText(label) and hasClickAction())
            button.assertHeightIsAtLeast(44.dp).assertWidthIsAtLeast(44.dp)
            val bounds = button.getUnclippedBoundsInRoot()
            assertTrue(bounds.bottom - bounds.top <= 64.dp)
            button.performClick()
        }
        app.runOnIdle { assertEquals(1, campuses); assertEquals(1, searches) }
    }

    @Test fun narrowNavigationKeepsEveryLabelAndOnlyOneSelectedDestination() {
        val tabs = PrimaryTabs(hidden = emptySet()).visible
        var chosen by mutableStateOf("timetable")
        var onlySchedule by mutableStateOf(false)
        val opened = mutableListOf<String>()
        show(240) {
            CampusTabs(if (onlySchedule) tabs.take(1) else tabs, chosen) {
                if (it == "forms" || it == "club") opened.add(it) else chosen = it
            }
        }
        for (entry in tabs) {
            val name = if (entry.id == "club") OrderingCopy.center else entry.label
            val tab = app.onNodeWithTag("tab-${entry.id}").performScrollTo()
            tab.assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp)
            app.onNodeWithText(name, useUnmergedTree = true).assertFullLabel(name)
            tab.performClick()
            app.onAllNodes(role(Role.Tab) and isSelected()).assertCountEquals(1)
        }
        app.runOnIdle {
            assertEquals(listOf("forms", "club"), opened)
            assertEquals("ai", chosen)
            onlySchedule = true
        }
        app.onNodeWithTag("tab-timetable").assertIsDisplayed().performClick()
        app.onAllNodes(role(Role.Tab)).assertCountEquals(0)
    }

    @Test fun knowledgeRetryFiltersAndCancelPreserveTheCourseView() {
        val repo = runBlocking { AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext).stored }
        val route = Route().apply { knowledge() }
        val ready = AcademicState(repository = repo, busy = false)
        var state by mutableStateOf(AcademicState(error = "校园数据读取失败"))
        show(240) {
            KnowledgeScreen(route, state, PersonalSettings()) { state = ready }
        }
        text("校园数据读取失败").assertIsDisplayed()
        text("重试").performClick()
        waitFor("筛选")
        app.onNodeWithText("筛选", useUnmergedTree = true).assertFullLabel("筛选")
        text("筛选").performClick()
        app.onNodeWithContentDescription("学年").performScrollTo().performClick()
        text("大三").performScrollTo().performClick()
        text("取消").performScrollTo().performClick()
        app.runOnIdle { assertTrue(route.knowledgeFilters.isEmpty()) }
        text("筛选").assertIsDisplayed().performClick()
        app.onNodeWithContentDescription("学年").performScrollTo().performClick()
        text("大三").performScrollTo().performClick()
        text("应用筛选").performScrollTo().performClick()
        app.runOnIdle { assertEquals("大三", route.knowledgeFilters["grade"]) }
        val graph = role(Role.Tab) and hasText("课程关系")
        app.onNode(graph).performScrollTo().performClick().assertIsSelected()
        app.runOnIdle { assertEquals("graph", route.knowledgeFilters["view"]) }
        app.onNodeWithContentDescription("查看课程").performScrollTo().assertIsDisplayed()
    }

    @Test fun pageControlsKeepTheSelectedNumberAndBothEndsAtDoubleSize() {
        var page by mutableIntStateOf(1)
        show(240) { Pages(page, 1000) { page = it } }
        val previous = app.onNodeWithContentDescription("上一页")
        val next = app.onNodeWithContentDescription("下一页")
        previous.assertIsNotEnabled().assertWidthIsAtLeast(44.dp)
        next.assertIsEnabled().assertWidthIsAtLeast(44.dp).performClick()
        text("2").assertIsDisplayed().assertIsSelected()
        app.runOnIdle { page = 100 }
        text("100").assertIsDisplayed().assertIsSelected()
        next.assertIsNotEnabled()
        previous.assertIsEnabled().performClick()
        app.runOnIdle { assertEquals(99, page) }
    }

    @Test fun timeFilterScrollsToTheActiveRangeAndOnlyChangesTheResults() {
        val route = Route().apply { search("all", "操作系统"); searchSince = "365"; searchPage = 3 }
        show(240) { SearchScreen(route, AcademicState()) {} }
        app.onNode(role(Role.RadioButton) and hasText("近一年")).assertIsSelected().assertIsDisplayed()
        app.onNode(role(Role.RadioButton) and hasText("全部时间")).performScrollTo().performClick().assertIsSelected()
        app.runOnIdle {
            assertEquals("", route.searchSince)
            assertEquals("all", route.scope)
            assertEquals(1, route.searchPage)
            assertEquals("操作系统", route.query)
        }
    }

    @Test fun halfScreenKeepsOneSearchFieldAndExposesAllFilters() {
        val route = Route().apply { search("all", "操作系统"); searchSince = "365"; searchPage = 3 }
        show(320, height = 220) { SearchScreen(route, AcademicState()) {} }
        val field = app.onNodeWithContentDescription("搜索课程、老师、地点、通知、资料")
        field.assertIsDisplayed().assertTextContains("操作系统")
        text("筛选").assertIsDisplayed().performClick()
        app.onNode(role(Role.RadioButton) and hasText("近一年")).assertIsSelected().assertIsDisplayed()
        app.onNode(role(Role.RadioButton) and hasText("全部时间")).performScrollTo().performClick()
        text("完成").performScrollTo().performClick()
        field.assertIsDisplayed().assertTextContains("操作系统")
        app.runOnIdle { assertEquals("", route.searchSince); assertEquals(1, route.searchPage) }
    }

    @Test fun halfScreenKeepsKnowledgeTabsAndCourseFiltersAccessible() {
        val repo = runBlocking { AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext).stored }
        val route = Route().apply { knowledge() }
        show(320, height = 225) { KnowledgeScreen(route, AcademicState(repository = repo, busy = false), PersonalSettings()) {} }
        waitFor("筛选")
        app.onNodeWithContentDescription("搜索课程、代码或章节").assertIsDisplayed()
        app.onNode(role(Role.Tab) and hasText("课程目录")).assertIsDisplayed().assertIsSelected()
        text("筛选").assertIsDisplayed().performClick()
        app.onNodeWithContentDescription("学年").performScrollTo().assertIsDisplayed()
        text("取消").performScrollTo().performClick()
        app.onNode(role(Role.Tab) and hasText("课程关系")).performScrollTo().performClick().assertIsSelected()
        app.onNodeWithContentDescription("查看课程").assertIsDisplayed()
    }

    @Test fun searchKeepsTheQueryOnRetryAndResetsPagesOnSourceChange() {
        val route = Route().apply { search("academic", "操作系统"); searchPage = 3 }
        var count = 0
        var state by mutableStateOf(AcademicState(error = "校园数据读取失败"))
        show(320) { SearchScreen(route, state) { count++; state = AcademicState() } }
        text("重试").performScrollTo().performClick()
        app.runOnIdle { assertEquals("操作系统", route.query); assertEquals(1, count) }
        text("正在搜索…").assertExists()
        app.onNodeWithText("全部来源", useUnmergedTree = true).assertFullLabel("全部来源")
        app.onNodeWithContentDescription("搜索来源").assertIsDisplayed().performClick()
        text("考试安排").performScrollTo().performClick()
        app.runOnIdle {
            assertEquals("exams", route.searchSource)
            assertEquals(1, route.searchPage)
            assertEquals("操作系统", route.query)
        }
        app.onNodeWithContentDescription("搜索课程、老师、地点、通知、资料").assertIsDisplayed().performTextReplacement("课")
        text("再多输入一个字").assertIsDisplayed()
        app.onNodeWithContentDescription("清空搜索").assertIsDisplayed().performClick()
        app.runOnIdle { assertEquals("", route.query) }
    }
}
