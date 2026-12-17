package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.app.assertFullLabel
import cn.studev.data.AcademicRepository
import cn.studev.design.LayersCopy
import cn.studev.world.CampusLine
import cn.studev.world.Moment
import cn.studev.world.Task
import cn.studev.world.TaskDeadline
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class WeekViewTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @OptIn(ExperimentalTestApi::class)
    @Test fun clockAndLayersKeepAWholeRowAboveDeadlinesWhenDatesSwitchLayout() {
        val repo = runBlocking { AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext) }
        val term = runBlocking { repo.term() }
        val saturday = LocalDate.parse(term.weeks[15].start).plusDays(5)
        val task = Task("report", "Report", due = TaskDeadline(saturday.toString()), modified = "2026-12-16T00:00:00.000Z")
        val line = runBlocking {
            CampusLine(term, repo.periods(), repo.schedule("B240402"), emptyList(), emptyList(), emptyMap(), null,
                tasks = listOf(task), guide = repo.guide)
        }
        var size by mutableStateOf(DpSize(328.dp, 540.dp))
        var font by mutableStateOf(1f)
        compose.runOnUiThread { compose.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(size) then DeviceConfigurationOverride.FontScale(font)) {
                StuDevTheme {
                    WeekView(line, line, saturday, Moment(saturday, 635), null, emptyList(), CampusLine.LAYER_ORDER, false, {}, {}, {})
                }
            }
        } }
        // The timetable has 16dp insets on each side. 299 and 300 straddle the six-day breakpoint.
        for ((width, height, scale) in listOf(Triple(328, 540, 1f), Triple(328, 168, 1f), Triple(299, 168, 1f),
            Triple(300, 168, 1f), Triple(288, 168, 2f))) {
            compose.runOnIdle { size = DpSize(width.dp, height.dp); font = scale }
            val clock = compose.onNode(hasText("10:35") and hasAnySibling(hasContentDescription(LayersCopy.title)), useUnmergedTree = true)
            clock.assertFullLabel("10:35")
            val bounds = clock.assertHeightIsAtLeast(10.dp).getBoundsInRoot()
            check(compose.onNodeWithContentDescription(LayersCopy.title, useUnmergedTree = true).getBoundsInRoot().bottom <= bounds.top)
            check(bounds.bottom <= compose.onNodeWithText("截止").assertIsDisplayed().getBoundsInRoot().top)
        }
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun largeTextKeepsDaysDistinctAndDatesPinnedWhenPeriodsNeedToScroll() {
        val line = runBlocking {
            val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
            CampusLine(repo.term(), repo.periods(), repo.schedule("B240402"), emptyList(), emptyList(), emptyMap(), null, guide = repo.guide)
        }
        val monday = line.term.weeks.map { LocalDate.parse(it.start) }.first { it.dayOfMonth in 14..20 }
        var opened: LocalDate? = null
        var size by mutableStateOf(DpSize(360.dp, 540.dp))
        compose.runOnUiThread { compose.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(size) then DeviceConfigurationOverride.FontScale(2f)) {
                StuDevTheme {
                    WeekView(line, line, monday, Moment(monday, 0), null, emptyList(), CampusLine.LAYER_ORDER, false, { opened = it }, {}, {})
                }
            }
        } }
        for (day in 0L..4L) {
            val date = monday.plusDays(day)
            compose.onNodeWithText(date.dayOfMonth.toString()).assertIsDisplayed().performClick()
            compose.runOnIdle { assertEquals(date, opened) }
        }
        compose.runOnIdle { size = DpSize(810.dp, 165.dp) }
        val date = compose.onNodeWithContentDescription("$monday，查看当天")
        val top = date.fetchSemanticsNode().positionInRoot.y
        val grid = compose.onNode(hasScrollAction())
        grid.performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertTrue(grid.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value() > 0f)
        assertEquals(top, date.assertIsDisplayed().fetchSemanticsNode().positionInRoot.y, 1f)
    }
}
