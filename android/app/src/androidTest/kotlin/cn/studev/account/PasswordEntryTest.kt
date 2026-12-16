package cn.studev.account

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import cn.studev.app.assertFullLabel
import kotlinx.coroutines.CompletableDeferred
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class PasswordEntryTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()
    private fun field(label: String) = app.onNode(hasContentDescription(label) and hasSetTextAction())
    private fun change(label: String, value: String) = field(label).performScrollTo().performTextReplacement(value)
    private fun submit() = app.onNodeWithTag("account-submit").performScrollTo().performClick()

    @Test fun registrationKeepsInputAndFocusAndDoesNotSendAnInvalidOrDuplicateRequest() {
        val limits = InstrumentationRegistry.getInstrumentation().targetContext.assets.open("world/password.json").bufferedReader().use {
            Json.decodeFromString<PasswordLimits>(it.readText())
        }
        val numbers = "8".repeat(limits.numericMin)
        assertNotNull(limits.problem(numbers.dropLast(1)))
        assertNull(limits.problem(numbers))
        assertNotNull(limits.problem("x".repeat(limits.min - 1)))
        assertNull(limits.problem("x".repeat(limits.min)))
        assertNull(limits.problem("x".repeat(limits.max)))
        assertNotNull(limits.problem("x".repeat(limits.max + 1)))
        val storage = object : AccountStorage {
            override suspend fun read() = StoredAccount(deviceId = "test-installation")
            override suspend fun write(value: StoredAccount) = error("Not signing in")
        }
        val replies = CompletableDeferred<PlatformReply>()
        val paths = mutableListOf<String>()
        val client = AccountClient(storage, PlatformTransport { path, _, _ ->
            paths.add(path)
            replies.await()
        })
        app.runOnUiThread { app.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(240.dp, 660.dp)) then
                DeviceConfigurationOverride.FontScale(2f)) {
                StuDevTheme { AccountScreen(client, onBack = {}) }
            }
        } }
        app.onNodeWithText("忘记密码？发邮件找回").performScrollTo().performClick()
        field("学号").assertIsFocused()
        app.onNodeWithText("请先填写学号。").assertExists()
        app.onNodeWithText("注册").performScrollTo().performClick()
        change("学号", "TEST123456")
        change("真实姓名", "示例")
        change("联系 QQ", "0") // Never request an avatar.
        change("密码", numbers.dropLast(1))
        change("确认密码", numbers.dropLast(1))
        for (label in listOf("用户协议", "隐私政策"))
            app.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertFullLabel(label)
        app.onNodeWithTag("account-submit").assertIsNotEnabled()
        app.onNodeWithContentDescription("同意用户协议与隐私政策").performScrollTo().performClick()
        submit()
        field("密码").assertIsFocused()
        app.onNodeWithText(limits.problem(numbers.dropLast(1))!!).assertExists()
        change("密码", numbers)
        submit()
        field("确认密码").assertIsFocused()
        app.onNodeWithText("两次输入的密码不一致。").assertExists()
        app.runOnIdle { assertTrue(paths.isEmpty()) }
        change("确认密码", numbers)
        submit()
        app.onNodeWithTag("account-submit").assertIsNotEnabled()
        app.runOnIdle { assertEquals(listOf("/auth/register"), paths) }
        replies.complete(PlatformReply(400, buildJsonObject {
            put("error", buildJsonObject { put("code", "PASSWORD_POLICY"); put("message", "请勿使用重复数字。") })
        }))
        app.waitUntil(5_000) { app.onAllNodesWithText("请勿使用重复数字。").fetchSemanticsNodes().isNotEmpty() }
        field("密码").assertIsFocused()
        field("学号").assertTextContains("TEST123456")
        field("真实姓名").assertTextContains("示例")
    }
}
