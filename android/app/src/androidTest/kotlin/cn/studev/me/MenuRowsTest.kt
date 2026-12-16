package cn.studev.me

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import cn.studev.app.assertFullLabel
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import cn.studev.MainActivity
import cn.studev.app.Navigation
import cn.studev.app.StuDevTheme
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class MenuRowsTest {
    @get:Rule val app = createAndroidComposeRule<MainActivity>()

    @Test fun captionsIconsLongClassAndOneSwitchActionSurviveLargeType() {
        val name = "B240402（计算机科学与技术）"
        val note = "课程选择和名称"
        var on by mutableStateOf(true)
        val actions = mutableListOf<String>()
        app.runOnUiThread { app.activity.setContent {
            DeviceConfigurationOverride(DeviceConfigurationOverride.ForcedSize(DpSize(320.dp, 580.dp))
                then DeviceConfigurationOverride.FontScale(2f)) {
                StuDevTheme { Column(Modifier.verticalScroll(rememberScrollState())) {
                    MenuRows(Navigation.schedule, mapOf(
                        "class" to MenuItem(detail = name) { actions.add("class") },
                        "lessons" to MenuItem(note = note) { actions.add("lessons") },
                        "run" to MenuItem(checked = on) { on = !on; actions.add("run") },
                    ))
                    MenuRows(Navigation.about, Navigation.about.flatten().associate { entry ->
                        entry.id to MenuItem { actions.add(entry.id) }
                    })
                } }
            }
        } }
        fun label(text: String) {
            app.onNodeWithText(text, useUnmergedTree = true).performScrollTo().assertFullLabel(text)
        }
        label(name)
        label(note)
        app.onNodeWithText(name).performClick()
        app.onNodeWithText(note).performClick()
        app.onAllNodes(isToggleable()).assertCountEquals(1)
        app.onNode(isToggleable()).performScrollTo().assertIsOn().performClick().assertIsOff()
        label("数据来源与许可")
        app.onNodeWithText("数据来源与许可").performClick()
        app.runOnIdle { assertEquals(listOf("class", "lessons", "run", "credits"), actions) }
    }
}
