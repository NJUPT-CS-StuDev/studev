package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import cn.studev.MainActivity
import cn.studev.app.Route
import cn.studev.app.StuDevTheme
import cn.studev.app.assertFullLabel
import cn.studev.data.AcademicRepository
import cn.studev.me.CampusSettings
import cn.studev.me.TaskStore
import cn.studev.world.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.time.LocalDate

@OptIn(ExperimentalTestApi::class)
class TaskRowsTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()
    private val title = "基于云计算平台的数据处理应用实验报告"
    private val context get() = app.activity.applicationContext
    private val repo by lazy { runBlocking { AcademicRepository.bundled(context).stored } }
    private val meeting by lazy { runBlocking { repo.schedule("B240402").first { "云计算" in it.course.name } } }
    private val now by lazy { Moment(runBlocking { LocalDate.parse(repo.term().weeks.first().start) }, 360) }
    private fun line(tasks: List<Task>) = runBlocking {
        CampusLine(repo.term(), repo.periods(), listOf(meeting), emptyList(), emptyList(), emptyMap(), null,
            tasks = tasks, guide = repo.guide)
    }
    private fun show(width: Int, scale: Float, body: @Composable () -> Unit) {
        app.runOnUiThread {
            app.activity.setContent {
                DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(width.dp, 760.dp)) then
                    DeviceConfigurationOverride.FontScale(scale)) {
                    StuDevTheme { Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) { body() } }
                }
            }
        }
    }
    private fun full(text: String) = app.onNodeWithText(text, useUnmergedTree = true).assertFullLabel(text)
    private fun task() = Task("long", title, course = Courses.identity(meeting), modified = "")

    @Test fun titleAndCourseRemainLegibleBesideTheCheckbox() {
        val task = task()
        val labels = TaskLabels(line(listOf(task)))
        val short = task.copy(id = "short", title = "复习组成原理", course = null)
        var opened = ""
        var checked = 0
        show(380, 1f) {
            TaskRow(task, { checked++ }, { opened = task.id }, labels = labels, now = now)
            TaskRow(short, {}, {}, labels = labels, now = now)
        }
        full(title)
        full("云计算")
        val bounds = app.onNodeWithText(short.title).getUnclippedBoundsInRoot()
        assertTrue(bounds.bottom - bounds.top <= 50.dp)
        app.onNodeWithContentDescription(title).assertIsOff().performClick()
        app.runOnIdle { assertEquals(1, checked); assertEquals("", opened) }
        app.onNodeWithText(title).performClick()
        app.runOnIdle { assertEquals(1, checked); assertEquals("long", opened) }
    }

    @Test fun largeTypeWrapsThePlanDeadlineStepsAndNotes() {
        val task = task().copy(date = now.date.toString(), start = 480, end = 570, note = "保留原件",
            due = TaskDeadline(now.date.plusDays(1).toString(), 870, listOf(0)))
        val step = Task("step", "检查云计算平台的数据结果与截图", parent = task.id, done = "done", modified = "")
        val items = listOf(task, step, step.copy(id = "more", done = null), step.copy(id = "old", deleted = true))
        val labels = TaskLabels(line(items))
        var checked = false
        var removed = false
        show(240, 2f) {
            TaskRow(task, {}, {}, labels = labels, now = now)
            TaskRow(step, { checked = true }, onRemove = { removed = true })
        }
        listOf(title, "云计算", "今天 08:00–09:30", "明天 14:30 截止", "1/2", step.title).forEach(::full)
        app.onNodeWithContentDescription("有备注", useUnmergedTree = true).assertIsDisplayed()
        app.onNodeWithContentDescription("有提醒", useUnmergedTree = true).assertIsDisplayed()
        app.onNodeWithContentDescription(step.title).assertIsOn().performClick()
        app.runOnIdle { assertTrue(checked); assertFalse(removed) }
        app.onNodeWithContentDescription("删除步骤 ${step.title}").performClick()
        app.runOnIdle { assertTrue(removed) }
    }

    @Test fun dayDeadlineOpensTheTaskWithItsFullName() {
        val task = task().copy(due = TaskDeadline(now.date.toString(), 870))
        val line = line(listOf(task))
        val store = TaskStore(context)
        var opened: LineEvent? = null
        show(320, 2f) {
            DayView(line, line, now.date, now, false, null, remember { Route() }, { null }, CampusLine.LAYER_ORDER, store) { opened = it }
        }
        full(title)
        full("14:30")
        full("云计算")
        app.onNodeWithText(title).performClick()
        app.runOnIdle { assertEquals(task, opened?.task) }
    }

    @Test fun weekdayAndDateStayOnSeparateWholeLinesEvenOnExamDays() {
        val exam = runBlocking { repo.exams("B240402").first() }
        val date = LocalDate.parse(exam.date)
        val monday = date.minusDays(date.dayOfWeek.value - 1L)
        val line = runBlocking { CampusLine(repo.term(), repo.periods(), emptyList(), emptyList(), listOf(exam),
            emptyMap(), null, guide = repo.guide) }
        val store = TaskStore(context)
        val route = Route()
        var compact by mutableStateOf(false)
        show(320, 1f) {
            val width = if (compact) 208.dp else 288.dp
            DeviceConfigurationOverride(DeviceConfigurationOverride.FontScale(if (compact) 2f else 1f)) {
                Box(Modifier.statusBarsPadding().width(width)) {
                    DayView(line, line, date, Moment(date, 360), false, null, route, { null }, CampusLine.LAYER_ORDER, store) {}
                }
            }
        }
        val selected = app.onNodeWithText(date.dayOfMonth.toString())
        selected.assertHeightIsEqualTo(48.dp)
        app.runOnIdle { compact = true }
        for (i in 0L..6L) {
            val day = monday.plusDays(i)
            val weekday = WEEKDAYS[day.dayOfWeek.value].drop(1)
            val number = day.dayOfMonth.toString()
            full(weekday)
            full(number)
            val dayBounds = app.onNodeWithText(weekday, useUnmergedTree = true).getUnclippedBoundsInRoot()
            val numberBounds = app.onNodeWithText(number, useUnmergedTree = true).getUnclippedBoundsInRoot()
            assertTrue(numberBounds.top >= dayBounds.bottom - 1.dp)
            assertTrue(numberBounds.bottom - numberBounds.top <= 43.dp)
            val cell = app.onNodeWithText(number)
            if (day == date) assertTrue(cell.getUnclippedBoundsInRoot().bottom - numberBounds.bottom >= 3.dp)
            cell.performClick()
            app.runOnIdle { assertEquals(day.takeUnless { it == date }, route.day) }
        }
    }

    @Test fun overlappingLabsOnlyMoveTheUnderlyingDayLabels() {
        val date = LocalDate.parse("2026-12-16")
        val line = runBlocking {
            CampusLine(repo.term(), repo.periods(), repo.schedule("B240402"), repo.labs("B240402"),
                emptyList(), emptyMap(), null, guide = repo.guide)
        }
        val layers = CampusLine.layers(line.on(date))
        val course = layers.single { it.event.meeting != null && it.event.name.contains("计算机组成原理") }
        val lab = layers.single { it.event.lab != null && it.event.start == course.labelEnd }
        val hidden = layers.single { it.event.meeting != null && it.labelStart == it.labelEnd }
        assertEquals("08:50", hm(course.labelEnd))
        val store = TaskStore(context)
        var opened: LineEvent? = null
        show(380, 1f) {
            Box(Modifier.statusBarsPadding()) {
                DayView(line, line, date, Moment(date, 360), false, null, remember { Route() }, { null }, CampusLine.LAYER_ORDER, store) { opened = it }
            }
        }
        fun description(event: LineEvent) = hasContentDescription("${hm(event.start)} 到 ${hm(event.end)}，${event.name}", substring = true)
        val card = app.onNode(description(course.event))
        val front = app.onNode(description(lab.event))
        val title = app.onNodeWithText(course.event.name, useUnmergedTree = true)
        val time = app.onNodeWithText("${hm(course.event.start)}–${hm(course.event.end)}", substring = true, useUnmergedTree = true)
        val edge = front.getUnclippedBoundsInRoot().top
        card.assertHeightIsEqualTo((course.event.end - course.event.start - 2).dp)
        assertTrue(card.getUnclippedBoundsInRoot().bottom > edge)
        assertTrue(title.getUnclippedBoundsInRoot().top >= card.getUnclippedBoundsInRoot().top)
        val bottom = time.getUnclippedBoundsInRoot().bottom
        assertTrue("Course label ends at $bottom, covering lab starts at $edge", bottom <= edge)
        time.performTouchInput { click() }
        app.runOnIdle { assertEquals(course.event, opened) }
        front.performTouchInput { click() }
        app.runOnIdle { assertEquals(lab.event, opened) }

        // The afternoon class is hidden for its full duration. Keep the card and its accessible action.
        val covered = app.onNode(description(hidden.event)).performScrollTo()
        covered.assertHeightIsEqualTo((hidden.event.end - hidden.event.start - 2).dp)
        app.onNode(hasAnyAncestor(description(hidden.event)) and hasText(hidden.event.name), useUnmergedTree = true).assertDoesNotExist()
        covered.performTouchInput { click(Offset(width - 4.dp.toPx(), center.y)) }
        app.runOnIdle {
            assertEquals(hidden.event.id, opened?.id)
            opened = null
        }
        covered.performSemanticsAction(SemanticsActions.OnClick)
        app.runOnIdle { assertEquals(hidden.event.id, opened?.id) }
    }

    @Test fun dayExamKeepsTheCompleteTimeRangeAndAccessibleDetails() {
        val exam = runBlocking { repo.exams("B240402").first() }
        val date = LocalDate.parse(exam.date)
        val line = runBlocking { CampusLine(repo.term(), repo.periods(), emptyList(), emptyList(), listOf(exam),
            emptyMap(), null, guide = repo.guide) }
        val store = TaskStore(context)
        val event = line.on(date).single()
        var opened: LineEvent? = null
        show(240, 2f) {
            Box(Modifier.statusBarsPadding()) {
                DayView(line, line, date, Moment(date, 360), false, null, remember { Route() }, { null }, CampusLine.LAYER_ORDER, store) { opened = it }
            }
        }
        val range = "${hm(event.start)}–${hm(event.end)}"
        val layouts = mutableListOf<TextLayoutResult>()
        app.onNodeWithText(range, substring = true, useUnmergedTree = true)
            .performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val text = layouts.single()
        assertTrue("Time range was cut: $range, first line ends at ${text.getLineEnd(0, true)}",
            text.getLineEnd(0, true) >= range.length && !text.didOverflowHeight && text.getLineRight(0) <= text.size.width + 1)
        val hour = "${event.start / 60 + 1}:00"
        val ruler = app.onNodeWithText(hour, useUnmergedTree = true)
        full(hour)
        ruler.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        assertEquals(1, layouts.last().lineCount)
        app.onNode(hasContentDescription(event.name, substring = true))
            .assert(hasContentDescription("${hm(event.start)} 到 ${hm(event.end)}", substring = true))
            .performClick()
        app.runOnIdle { assertEquals(event, opened) }
    }

    @Test fun courseAndLabKeepTheirRoomAtNormalSizeAndFullClockAtLargeSize() {
        val line = runBlocking {
            CampusLine(repo.term(), repo.periods(), listOf(meeting), repo.labs("B240402"), emptyList(), emptyMap(), null, guide = repo.guide)
        }
        val events = line.lessonsAndExams()
        val lesson = events.first { it.meeting != null && it.room != null }
        val lab = events.first { it.lab != null && it.room != null && it.start != lesson.start }
        val entries = listOf(lesson, lab)
        var compact by mutableStateOf(false)
        var opened: LineEvent? = null
        show(380, 1f) {
            DeviceConfigurationOverride(DeviceConfigurationOverride.FontScale(if (compact) 2f else 1f)) {
                Column(Modifier.statusBarsPadding()) {
                    entries.forEach { event ->
                        EventTile(event, 0, false, Modifier.width(if (compact) 164.dp else 304.dp).height((event.end - event.start - 2).dp), true) {
                            opened = event
                        }
                    }
                }
            }
        }
        for (event in entries) {
            val range = "${hm(event.start)}–${hm(event.end)}"
            val detail = listOfNotNull(range, event.lab?.project, Names.room(event.room)).joinToString(" · ")
            full(detail)
        }
        app.runOnIdle { compact = true }
        for (event in entries) {
            val range = "${hm(event.start)}–${hm(event.end)}"
            full(range)
            val cell = app.onNode(hasContentDescription("${hm(event.start)} 到 ${hm(event.end)}", substring = true))
            cell.assertHeightIsEqualTo((event.end - event.start - 2).dp).performClick()
            app.runOnIdle { assertEquals(event, opened) }
        }
    }

    @Test fun timedCardKeepsAnAccessibleFullNameAndDoesNotPaintPartialLines() {
        val task = task().copy(date = now.date.toString(), start = 540)
        val event = taskEvent(task, now.date)
        var opened = false
        show(240, 2f) {
            EventTile(event, null, false, Modifier.width(164.dp).height(40.dp), true) { opened = true }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        app.onNodeWithText(title, useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val result = layouts.single()
        assertTrue("height=${result.size.height}, bottom=${result.getLineBottom(result.lineCount - 1)}",
            result.getLineBottom(result.lineCount - 1) <= result.size.height + 1f)
        assertTrue(result.isLineEllipsized(result.lineCount - 1))
        app.onNode(hasContentDescription(title, substring = true)).performClick()
        app.runOnIdle { assertTrue(opened) }
    }

    @Test fun tallTimedCardShowsTheWholeTitleAndTime() {
        val task = task().copy(date = now.date.toString(), start = 540, end = 630)
        val event = taskEvent(task, now.date)
        show(320, 1.5f) {
            EventTile(event, null, false, Modifier.width(230.dp).height(135.dp), true) {}
        }
        full(title)
        full("09:00–10:30")
    }

    @Test fun dragFromWrappedTitleReschedulesWithoutOpening() {
        val task = task()
        val line = line(listOf(task))
        val store = TaskStore(context)
        val original = store.all.value
        val settings = CampusSettings(context)
        var opened = false
        try {
            show(320, 1.5f) { TaskList(line, now, store, settings) { opened = true } }
            full(title)
            val row = app.onNodeWithText(title)
            row.performTouchInput {
                down(center)
                advanceEventTime(900)
                moveBy(Offset(0f, 1f))
            }
            val target = app.onNodeWithText("放到这里，改到今天").assertIsDisplayed().fetchSemanticsNode().boundsInRoot.center
            val bounds = row.fetchSemanticsNode().boundsInRoot
            row.performTouchInput {
                moveTo(target - bounds.topLeft)
                up()
            }
            app.runOnIdle {
                assertFalse(opened)
                val saved = store.all.value.single { it.id == task.id }
                assertEquals(now.date.toString(), saved.due?.date)
                assertEquals(title, saved.title)
                assertEquals(task.course, saved.course)
            }
        } finally {
            store.adopt(original)
        }
    }
}
