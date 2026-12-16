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
import cn.studev.data.AcademicRepository
import cn.studev.world.CampusLine
import cn.studev.world.Moment
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class WeekViewTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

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
