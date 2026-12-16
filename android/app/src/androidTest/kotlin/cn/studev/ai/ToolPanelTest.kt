package cn.studev.ai

import android.content.Context
import android.view.KeyEvent
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.app.assertFullLabel
import java.util.UUID
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class ToolPanelTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun invalidServiceStaysLocalBackCancelsAndOnlyConfirmationRemoves() {
        val device = InstrumentationRegistry.getInstrumentation()
        val ctx = device.targetContext
        val id = "test-mcp-${UUID.randomUUID()}"
        val prefs = ctx.getSharedPreferences(id, Context.MODE_PRIVATE)
        val server = RemoteServer(id, "示例服务", "https://example.invalid/")
        RemoteMcpPreferences.save(prefs, listOf(server))
        try {
            app.runOnUiThread { app.activity.setContent {
                DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(320.dp, 660.dp)) then
                    DeviceConfigurationOverride.FontScale(2f)) {
                    StuDevTheme { CampusToolsSheet(prefs, prefs) { error("Unexpected exit") } }
                }
            } }
            fun action(label: String) = app.onNodeWithText(label).performScrollTo().performClick()
            action(server.name)
            app.onNode(hasContentDescription("HTTPS 地址") and hasSetTextAction()).performScrollTo().performTextReplacement("http://example.invalid/")
            app.onNodeWithText("请输入有效的 HTTPS 地址").assertExists()
            app.onNodeWithText("连接并启用").assertIsNotEnabled()
            app.onNodeWithText("保存").assertIsNotEnabled()
            for (label in listOf("连接并启用", "保存", "移除"))
                app.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertFullLabel(label)
            action("移除")
            app.onNodeWithText("取消").performClick()
            assertEquals(listOf(server), RemoteMcpPreferences.read(prefs))
            app.onNodeWithText("确认移除").assertDoesNotExist()
            app.onNodeWithContentDescription("返回").performClick()
            app.waitUntil(5_000) { app.onAllNodesWithText(server.name).fetchSemanticsNodes().isNotEmpty() }
            action(server.name)
            app.onNode(hasContentDescription("HTTPS 地址") and hasSetTextAction()).assertTextContains(server.url)
            action("移除")
            app.onNodeWithText("确认移除").assertIsDisplayed()
            app.waitForIdle()
            device.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            app.waitUntil(5_000) { app.onAllNodesWithText("确认移除").fetchSemanticsNodes().isEmpty() }
            assertEquals(listOf(server), RemoteMcpPreferences.read(prefs))
            action("移除")
            app.onNodeWithText("确认移除").performClick()
            app.runOnIdle { assertTrue(RemoteMcpPreferences.read(prefs).isEmpty()) }
        } finally { ctx.deleteSharedPreferences(id) }
    }
}
