package cn.studev.ai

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
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.app.assertFullLabel
import cn.studev.world.CampusTools
import cn.studev.world.Task
import cn.studev.world.TaskProposal
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class DraftsTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun selectionControlsTheActionAndOnlySelectedChangesAreSaved() {
        val old = listOf(Task("1", "报告", note = "旧备注", modified = "v1"),
            Task("2", "复习", note = "删除此备注", done = "v1", modified = "v1"))
        val add = CampusTools.proposal(buildJsonObject { put("title", "读书") }, old)
        val done = CampusTools.proposal(buildJsonObject {
            put("id", "1"); put("title", "报告"); put("done", true); put("note", "线下提交")
        }, old)
        val reopen = CampusTools.proposal(buildJsonObject {
            put("id", "2"); put("title", "复习"); put("done", false); put("note", "")
        }, old)
        val saved = mutableListOf<TaskProposal>()
        var keys by mutableStateOf(emptySet<String>())
        app.runOnUiThread { app.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(240.dp, 640.dp)) then
                DeviceConfigurationOverride.FontScale(2f)) {
                StuDevTheme { Column(Modifier.verticalScroll(rememberScrollState())) {
                    Drafts(listOf(add, done, reopen), keys, { rows ->
                        saved += rows
                        keys = saved.map { it.key }.toSet()
                    }) { error("unexpected removal") }
                } }
            }
        } }
        fun label(text: String) = app.onNodeWithText(text, useUnmergedTree = true).performScrollTo().assertFullLabel(text)
        fun click(text: String) = app.onNodeWithText(text).performScrollTo().performClick()
        for (line in listOf("新增 · 读书", "修改 · 报告", "标为已完成", "备注 · 线下提交", "重新打开", "清空备注", "保存全部待办")) label(line)
        click("修改 · 报告")
        label("保存 2 项待办")
        click("修改 · 复习")
        label("添加 1 项待办")
        click("新增 · 读书")
        app.onNodeWithText("添加 0 项待办").assertIsNotEnabled()
        assertTrue(saved.isEmpty())
        click("修改 · 报告")
        click("修改 · 复习")
        click("保存 2 项待办")
        app.runOnIdle { assertEquals(listOf(done, reopen), saved) }
        click("新增 · 读书")
        label("添加全部待办")
        click("添加全部待办")
        label("已保存 3 项待办")
        assertEquals(listOf(done, reopen, add), saved)
    }
}
