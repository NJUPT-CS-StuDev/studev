package cn.studev.timetable

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.world.Task
import cn.studev.world.TaskSuggestion
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class TaskSuggestionTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun confirmOnceWithoutParsingTextOrCopyingTheEventDate() {
        val exam = TaskSuggestion("exam:id", "复习明天上午九点 !!", "A", "2027-01-09")
        val lab = TaskSuggestion("lab:id", "路由实验报告", "B", "2026-12-24")
        val saved = mutableListOf<Task>()
        val consumed = mutableListOf<String>()
        var offers by mutableStateOf(listOf(exam, lab))
        var permitSave = false
        app.runOnUiThread { app.activity.setContent {
            StuDevTheme { Column {
                TaskSuggestions(offers, add = { item ->
                    permitSave && saved.add(item.toTask("created"))
                }, setAside = { id ->
                    consumed.add(id)
                    offers = offers.filterNot { it.key == id }
                })
            } }
        } }
        app.onNodeWithText(exam.title).assertDoesNotExist()
        app.onNodeWithText("待办建议").performClick()
        app.onNodeWithText("1月9日 考试").assertIsDisplayed()
        app.onNodeWithText("12月24日 实验").assertIsDisplayed()
        app.onAllNodesWithText("截止", substring = true).assertCountEquals(0)
        app.onAllNodesWithText("添加到待办")[0].performClick()
        app.onNodeWithText("暂不设置截止日期", substring = true).assertIsDisplayed()
        app.onNodeWithText("取消").performClick()
        app.runOnIdle { assertTrue(saved.isEmpty()); assertTrue(consumed.isEmpty()) }
        app.onAllNodesWithText("忽略")[1].performClick()
        app.onNodeWithText(lab.title).assertDoesNotExist()
        app.onNodeWithText("添加到待办").performClick()
        app.onNodeWithText("保存").performClick()
        app.runOnIdle {
            assertTrue(saved.isEmpty())
            assertEquals(listOf(lab.key), consumed)
            permitSave = true
        }
        app.onNodeWithText("添加到待办").performClick()
        app.onNodeWithText("保存").performClick()
        app.onNodeWithText("待办建议").assertDoesNotExist()
        app.runOnIdle {
            assertEquals(listOf(lab.key, exam.key), consumed)
            assertEquals(listOf(Task("created", exam.title, course = exam.course, modified = "")), saved)
        }
    }
}
