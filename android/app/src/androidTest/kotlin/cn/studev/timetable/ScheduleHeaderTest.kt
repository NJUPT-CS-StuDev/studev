package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import cn.studev.app.assertFullLabel
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import cn.studev.MainActivity
import cn.studev.app.LocalMeAction
import cn.studev.app.StuDevTheme
import cn.studev.design.ScheduleCopy
import dev.linen.ui.ChoiceOption
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class ScheduleHeaderTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    private val autumn = "2026-08-31"
    private val spring = "2027-02-22"
    private val terms = listOf(
        ChoiceOption(autumn, "第一学期", detail = "本学期"),
        ChoiceOption(spring, "第二学期")
    )
    private val titles = mapOf(
        "day" to ("12月15日 周二" to "第 16 周"),
        "week" to ("第 16 周" to "12月14日 – 12月20日"),
        "term" to ("2026–2027 学年" to "第 16 / 20 周"),
        "exam" to ("考试" to "2026–2027 学年"),
        "list" to (ScheduleCopy.todo to "暂无待办")
    )
    private fun role(role: Role) = SemanticsMatcher.expectValue(SemanticsProperties.Role, role)
    private fun tab(name: String) = app.onNode(role(Role.Tab) and hasText(name))
    private fun radio(name: String) = app.onNode(role(Role.RadioButton) and hasText(name))
    private fun scope() = app.onNodeWithContentDescription("切换学期")
    private fun management() = app.onNodeWithText(ScheduleCopy.management)
    private fun checkLabel(text: String) {
        app.onNodeWithText(text, useUnmergedTree = true).assertFullLabel(text)
    }

    private var scale by mutableStateOf("week")
    private var selected by mutableStateOf(autumn)
    private var count = 0
    private var managed = 0

    private fun show(width: Int, font: Float, mine: Boolean = true, choices: List<ChoiceOption<String>> = terms, height: Int = 640) {
        app.runOnUiThread {
            app.activity.setContent {
                DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(width.dp, height.dp)) then
                        DeviceConfigurationOverride.FontScale(font)
                ) {
                    StuDevTheme {
                        CompositionLocalProvider(LocalMeAction provides {}) {
                            Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                                val (title, detail) = titles.getValue(scale)
                                TimetableHeader(title, detail, scale, mine, selected, choices,
                                    onTerm = { count++; selected = it }, onMyTimetable = {},
                                    onSchedule = { managed++ }, onSelect = { scale = it },
                                    onShift = {}, onToday = {})
                                Box(Modifier.weight(1f).fillMaxWidth().testTag("body"))
                            }
                        }
                    }
                }
            }
        }
    }

    @Test fun sameScopeAboveTheTabsInEveryCalendarView() {
        show(900, 1f)
        val top = scope().getBoundsInRoot().top
        for (name in listOf("周", "天", "学期", "考试")) {
            tab(name).performClick().assertIsSelected()
            app.onAllNodesWithContentDescription("切换学期").assertCountEquals(1)
            app.onAllNodesWithText(ScheduleCopy.management).assertCountEquals(1)
            check(kotlin.math.abs((top - scope().getBoundsInRoot().top).value) < 1f)
            check(scope().getBoundsInRoot().bottom <= tab(name).getBoundsInRoot().top)
            scope().assert(role(Role.Button)).assertTextContains("第一学期")
            app.onNodeWithText("本学期").assertDoesNotExist()
            radio("第二学期").assertDoesNotExist()
            management().assertIsDisplayed()
        }
        scope().performClick()
        radio("第一学期").assertIsSelected().assertTextContains("本学期")
        radio("第二学期").assertIsNotSelected().performClick()
        scope().assertTextContains("第二学期").performClick()
        radio("第一学期").assertIsNotSelected().assertTextContains("本学期")
        app.onAllNodes(role(Role.RadioButton) and isSelected()).assertCountEquals(1)
        radio("第二学期").assertIsSelected().performClick()
        app.runOnIdle { assertEquals(1, count); selected = autumn }
        scope().assertTextContains("第一学期")
        app.runOnIdle { assertEquals(1, count) }
        tab(ScheduleCopy.todo).performClick()
        scope().assertDoesNotExist()
        management().assertIsDisplayed()
    }

    @Test fun phoneWeekShowsEveryTabBesideTheWeekControls() {
        show(412, 1f)
        val next = app.onNodeWithContentDescription("上一周").assertIsDisplayed().getBoundsInRoot()
        for (label in listOf("天", "周", "学期", "考试", ScheduleCopy.todo)) {
            val bounds = tab(label).assertIsDisplayed().assertWidthIsAtLeast(44.dp).getBoundsInRoot()
            check(bounds.right <= next.left && bounds.bottom > next.top && bounds.top < next.bottom)
        }
    }

    @Test fun compactScopeBigTextAndAccountFitWithoutSidewaysScrolling() {
        scale = "exam"
        show(320, 2f)
        checkLabel("2026–2027 学年")
        checkLabel(ScheduleCopy.management)
        app.onNodeWithContentDescription("个人中心").assertHasClickAction().assertIsDisplayed()
        val button = scope().assert(role(Role.Button)).assertIsDisplayed()
        val buttonBox = button.getBoundsInRoot()
        val action = management().getBoundsInRoot()
        check(buttonBox.left >= 0.dp && buttonBox.right <= 320.dp)
        check(action.left >= 0.dp && action.right <= 320.dp)
        check(buttonBox.right <= action.left || action.right <= buttonBox.left ||
            buttonBox.bottom <= action.top || action.bottom <= buttonBox.top)
        button.performClick()
        radio("第一学期").assertIsSelected().assertTextContains("本学期")
        radio("第二学期").assertIsDisplayed().performClick()
        scope().assertTextContains("第二学期")
        management().performClick()
        app.runOnIdle { assertEquals(spring, selected); assertEquals(1, managed); assertEquals(1, count) }
    }

    @Test fun splitWindowKeepsAnIndependentAreaForTheWeek() {
        show(600, 2f, height = 260)
        app.onNodeWithTag("body").assertHeightIsAtLeast(138.dp)
        app.onNodeWithContentDescription("下一周").assertIsDisplayed()
        app.onNodeWithContentDescription("个人中心").assertHasClickAction().assertIsDisplayed()
        tab("周").assertIsSelected().assertHeightIsAtLeast(44.dp)
        app.onNodeWithText("第 16 周").performClick()
        management().assertIsDisplayed().performClick()
        app.runOnIdle { assertEquals(1, managed) }
        management().assertDoesNotExist()
    }

    @Test fun halfScreenKeepsFullTabsAndTermSelectionWithoutScrollingTheHeader() {
        show(360, 1f, height = 300)
        val body = app.onNodeWithTag("body").assertHeightIsAtLeast(168.dp).getBoundsInRoot()
        val next = app.onNodeWithContentDescription("下一周").assertIsDisplayed().getBoundsInRoot()
        for (name in listOf("天", "周", "学期", "考试", ScheduleCopy.todo)) {
            val box = tab(name).assertIsDisplayed().assertHeightIsAtLeast(44.dp).getBoundsInRoot()
            check(box.top >= next.bottom && box.bottom <= body.top)
        }
        app.onNodeWithText("第 16 周").performClick()
        scope().performClick()
        radio("第二学期").performClick()
        app.runOnIdle { assertEquals(spring, selected); assertEquals(1, count) }
        scope().assertDoesNotExist()
        tab("周").assertIsSelected().assertIsDisplayed()
    }

    @Test fun narrowWindowStacksTheWeekButtonsBeforeCrowdingItsTitle() {
        show(240, 2f, height = 310)
        val title = app.onNodeWithText("第 16 周").assertIsDisplayed().getBoundsInRoot()
        val today = app.onNodeWithText("今天").assertIsDisplayed().getBoundsInRoot()
        val previous = app.onNodeWithContentDescription("上一周").assertIsDisplayed().getBoundsInRoot()
        val next = app.onNodeWithContentDescription("下一周").assertIsDisplayed().getBoundsInRoot()
        check(previous.top >= title.bottom && previous.right <= today.left && next.left >= today.right)
        check(next.right <= app.onNodeWithContentDescription("个人中心").assertIsDisplayed().getBoundsInRoot().left)
        tab("周").assertIsDisplayed().assertIsSelected()
    }

    @Test fun noAssignmentToOthersAndNoChoiceWhenOnlyOneTerm() {
        show(420, 1f, mine = false, choices = terms.take(1))
        scope().assertDoesNotExist()
        management().assertDoesNotExist()
        tab("周").assertIsDisplayed().assertIsSelected()
        app.onNodeWithContentDescription("上一周").assertIsDisplayed()
        app.onNodeWithContentDescription("下一周").assertIsDisplayed()
    }
}
