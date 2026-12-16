package cn.studev.ai

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import cn.studev.MainActivity
import cn.studev.app.StuDevTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class ModelPickerTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun compactTriggerAndSearchKeepProviderIdentityAndDoNotChangeTheModelOnManage() {
        val name = "long-model-name-for-a-narrow-composer"
        val free = FreeService("免费额度", name, "")
        val first = ModelService("first", "甲服务", "https://example.invalid", "test",
            models = listOf(OfferedModel(name), OfferedModel("不可用", enabled = false)))
        val catalog = ModelCatalog(listOf(first,
            first.copy(id = "second", name = "乙服务"),
            first.copy(id = "third", name = "丙服务", models = (1..3).map { OfferedModel("model-$it") }),
            first.copy(id = "off", name = "已禁用", enabled = false),
            first.copy(id = "invalid", name = "地址无效", base = "invalid"),
            first.copy(id = "missing", name = "未配置", key = "")
        ))
        var current by mutableStateOf(ModelSelection())
        var enabled by mutableStateOf(true)
        var managed = 0
        app.runOnUiThread {
            app.activity.setContent {
                DeviceConfigurationOverride(
                    DeviceConfigurationOverride.ForcedSize(DpSize(320.dp, 720.dp)) then
                        DeviceConfigurationOverride.FontScale(2f)
                ) {
                    StuDevTheme {
                        Box(Modifier.width(120.dp).statusBarsPadding()) {
                            ChatModelPicker(catalog, current, free, enabled, { managed++ }) { current = it }
                        }
                    }
                }
            }
        }
        val trigger = app.onNodeWithContentDescription("选择模型")
        val manage = app.onNodeWithText("添加或管理模型")
        val results = mutableListOf<TextLayoutResult>()
        app.onNodeWithText(name, useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        assertEquals(1, results.single().lineCount)
        manage.assertDoesNotExist()
        app.onNodeWithText(free.providerName).assertDoesNotExist()
        trigger.performClick()
        val input = app.onNode(hasSetTextAction())
        for (blocked in listOf("已禁用", "不可用", "未配置", "地址无效")) {
            input.performTextReplacement(blocked)
            app.onNodeWithText("没有匹配的模型").assertIsDisplayed()
        }
        input.performTextReplacement("乙服务")
        app.onNode(hasText(name) and hasText("乙服务")).performClick()
        app.runOnIdle { assertEquals(ModelSelection("second", name), current) }
        trigger.performClick()
        manage.assertIsDisplayed().performClick()
        manage.assertDoesNotExist()
        app.runOnIdle {
            assertEquals(1, managed)
            assertEquals(ModelSelection("second", name), current)
            enabled = false
        }
        trigger.assertIsNotEnabled()
    }
}
