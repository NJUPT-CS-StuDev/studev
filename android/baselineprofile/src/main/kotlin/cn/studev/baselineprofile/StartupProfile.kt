package cn.studev.baselineprofile

import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Start the app, then open each tab once: what a student does first is what is compiled ahead of time. */
@RunWith(AndroidJUnit4::class)
class StartupProfile {
    @get:Rule val rule = BaselineProfileRule()

    @Test
    fun generate() = rule.collect(packageName = "cn.studev", includeInStartupProfile = true) {
        pressHome()
        startActivityAndWait()
        for (tab in listOf("世界", "知识", "搜索", "AI", "课表")) {
            checkNotNull(device.wait(Until.findObject(By.text(tab)), 8_000)) { "Missing tab $tab" }.click()
            device.waitForIdle()
        }
    }
}
