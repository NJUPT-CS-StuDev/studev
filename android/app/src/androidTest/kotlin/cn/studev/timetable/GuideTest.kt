package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.data.AcademicRepository
import cn.studev.timetable.personal.Announcement
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test

class GuideTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun switchingToAnEmptyHistoryRemovesTheEntireSection() {
        val published = runBlocking { AcademicRepository.bundled(compose.activity).examRecord("B240402") }
        var record by mutableStateOf(published)
        compose.runOnUiThread { compose.activity.setContent {
            StuDevTheme { ExamRecordView(record) }
        } }
        compose.onNodeWithText("班级考表更新记录").assertIsDisplayed()
        compose.runOnIdle { record = published.copy(history = emptyList()) }
        compose.onNodeWithText("班级考表更新记录").assertDoesNotExist()
        compose.onNodeWithText("0 版").assertDoesNotExist()
        compose.runOnIdle { record = published }
        compose.onNodeWithText("班级考表更新记录").assertIsDisplayed()
    }

    @Test fun noticeFollowsBodyTermAndPersonalView() {
        val first = "2098-2099-1"
        val second = "2098-2099-2"
        val prefs = compose.activity.getSharedPreferences("notices", 0)
        val edition = runBlocking { AcademicRepository.bundled(compose.activity).guide }.copy(notices = mapOf(first to listOf("测试通知"), second to listOf("测试通知")))
        var guide by mutableStateOf(edition)
        var term by mutableStateOf(first)
        var personal by mutableStateOf(false)
        try {
            compose.runOnUiThread { compose.activity.setContent {
                StuDevTheme { Announcement(guide, term, personal) }
            } }
            compose.onNodeWithText("测试通知").assertIsDisplayed()
            compose.onNodeWithText(guide.title).performClick()
            compose.runOnIdle { guide = guide.copy(check = "更新核对说明") }
            compose.onNodeWithText("测试通知").assertDoesNotExist()
            compose.runOnIdle { term = second }
            compose.onNodeWithText("测试通知").assertIsDisplayed()
            compose.runOnIdle { term = first }
            compose.onNodeWithText("测试通知").assertDoesNotExist()
            compose.runOnIdle { guide = guide.copy(notices = mapOf(first to listOf("新通知"))) }
            compose.onNodeWithText("新通知").assertIsDisplayed()
            compose.runOnIdle { personal = true }
            compose.onNodeWithText("新通知").assertDoesNotExist()
            compose.onNodeWithText(guide.title).assertDoesNotExist()
            compose.onNodeWithText(guide.personal).assertIsDisplayed()
            compose.runOnIdle { personal = false; guide = guide.copy(notices = emptyMap()) }
            compose.onNodeWithText("新通知").assertDoesNotExist()
            compose.onNodeWithText(guide.title).assertDoesNotExist()
            compose.onNodeWithText(guide.check).assertIsDisplayed()
            compose.onNodeWithText(guide.bulletin.label + " ↗").assertIsDisplayed()
            compose.onNodeWithText(guide.registrar.label + " ↗").assertIsDisplayed()
        } finally {
            prefs.edit().remove("exams-$first").apply()
        }
    }
}
