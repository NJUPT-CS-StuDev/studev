package cn.studev.app

import cn.studev.BuildConfig
import java.io.File
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AppUpdatesTest {
    @get:Rule val folder = TemporaryFolder()

    private val installed = BuildConfig.VERSION_CODE
    private val target = BuildConfig.APPLICATION_ID
    private fun manifest(code: Int, id: String = target, version: String = "6.0.1") =
        """{"android":{"applicationId":"$id","versionCode":$code,"versionName":"$version"},"campus_entry":"https://example.org"}"""

    @Test fun onlyThisApplicationsNewerBuildRequiresAnUpdate() = runBlocking {
        val receipt = File(folder.root, "app.json")
        val updates = AppUpdates(receipt)
        assertFalse(updates.check { throw IOException() })
        assertFalse(updates.check { "{" })
        assertFalse(updates.check { manifest(installed + 1, "cn.example") })
        assertFalse(updates.check { manifest(installed + 1, version = "") })
        assertTrue(updates.check { manifest(installed - 1) })
        assertTrue(updates.check { manifest(installed) })
        assertNull(updates.required.value)
        assertFalse(receipt.exists())
        assertTrue(updates.check { manifest(installed + 1) })
        assertEquals(installed + 1, updates.required.value?.versionCode)
        assertTrue(updates.check { manifest(installed) })
        val restarted = AppUpdates(receipt)
        assertFalse(restarted.check { throw IOException() })
        assertEquals(installed + 1, restarted.required.value?.versionCode)
        receipt.writeText(manifest(installed))
        val current = AppUpdates(receipt)
        assertFalse(current.check { throw IOException() })
        assertNull(current.required.value)
    }
}
