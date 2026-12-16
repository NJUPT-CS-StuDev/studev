package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.data.AcademicRepository
import cn.studev.world.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class LabCoursesTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @OptIn(ExperimentalTestApi::class)
    @Test fun openingCourseIsIndependentOfAttendanceAndKeepsSessionChoices() {
        val labs = runBlocking {
            val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
            repo.labs("B240402").groupBy(Labs::courseKey).values.first { it.size > 1 }
        }
        val first = labs.first()
        val title = Names.course(first.course.name)
        var choices by mutableStateOf(LabChoices())
        app.runOnUiThread { app.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(320.dp, 540.dp)) then DeviceConfigurationOverride.FontScale(2f)) {
                StuDevTheme { Column(Modifier.verticalScroll(rememberScrollState())) {
                    LabCourses(labs, choices) { change -> choices = change(choices) }
                } }
            }
        } }
        val head = app.onNodeWithText(title)
        val master = app.onNodeWithContentDescription("参加${title}实验")
        val session = app.onAllNodesWithText(first.project)[0]
        assertTrue(master.fetchSemanticsNode().boundsInRoot.left >= head.fetchSemanticsNode().boundsInRoot.right)
        master.assertIsOn()
        head.performClick()
        session.assertIsOn().performScrollTo().performClick()
        app.runOnIdle { assertEquals(listOf(first.id), choices.skip) }
        master.performScrollTo().performClick().assertIsOff()
        session.assertIsNotEnabled()
        app.runOnIdle { assertTrue(Labs.attending(labs, choices).isEmpty()) }
        master.performClick().assertIsOn()
        session.assertIsEnabled().assertIsOff()
        app.runOnIdle {
            assertEquals(labs.drop(1), Labs.attending(labs, choices))
            choices = choices.copy(off = listOf(Labs.sheet(first)))
        }
        master.assertIsNotEnabled()
        session.assertIsNotEnabled()
    }
}
