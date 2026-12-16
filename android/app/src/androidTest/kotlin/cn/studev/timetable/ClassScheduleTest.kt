package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.*
import cn.studev.data.AcademicRepository
import cn.studev.design.ScheduleCopy
import cn.studev.me.PersonalSettings
import cn.studev.world.Moment
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test

class ClassScheduleTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun noPublicExamsInSpringIsNotAnEmptyPersonalSchedule() {
        val state = runBlocking {
            val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
            val year = repo.calendar()
            val spring = repo.forSemester(year.single { it.number == 2 && it.schedule != null }).stored
            AcademicState(repository = spring, term = spring.term(), periods = spring.periods(), calendar = year)
        }
        val route = Route().apply {
            timetable("class", "B240402", "exam", LocalDate.parse(state.term!!.weeks.first().start))
        }
        val now = Moment(LocalDate.parse(state.calendar.first { it.number == 1 }.start), 480)
        app.runOnUiThread {
            val model = ViewModelProvider(app.activity)[CampusModel::class.java]
            app.activity.setContent { StuDevTheme {
                TimetableScreen(route, model, state, PersonalSettings(), true, now, { null }, {}, { _, _ -> })
            } }
        }
        app.waitUntil(15_000) { app.onAllNodesWithText(ScheduleCopy.examUnpublished).fetchSemanticsNodes().isNotEmpty() }
        app.onNodeWithText("B240402").assertIsDisplayed()
        app.onNodeWithText(ScheduleCopy.examUnpublished).assertIsDisplayed()
        app.onNodeWithText("我的课表").assertIsDisplayed()
        app.onNodeWithText(ScheduleCopy.management).assertDoesNotExist()
        app.onNodeWithText("0 场", substring = true).assertDoesNotExist()
        app.onNodeWithText("0 版", substring = true).assertDoesNotExist()
        app.onNodeWithText("导入个人考表").assertDoesNotExist()
        app.onNodeWithText(state.repository!!.guide.check).assertIsDisplayed()
    }
}
