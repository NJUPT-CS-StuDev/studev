package cn.studev.app

import cn.studev.BuildConfig
import cn.studev.data.AcademicRepository
import cn.studev.data.dataJson
import cn.studev.data.replaceText
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable internal data class AppRelease(val applicationId: String, val versionName: String, val versionCode: Int)
@Serializable private data class ReleasePage(val android: AppRelease)

/** Only the published Android build can require installation. Campus data changes independently. */
internal class AppUpdates(private val receipt: File) {
    private val pending = MutableStateFlow<AppRelease?>(null)
    val required = pending.asStateFlow()
    private val checking = Mutex()

    private fun read(text: String): AppRelease {
        val app = dataJson.decodeFromString<ReleasePage>(text).android
        require(app.applicationId == BuildConfig.APPLICATION_ID && app.versionCode > 0 &&
            app.versionName.matches(Regex("""\d+\.\d+\.\d+""")))
        return app
    }

    suspend fun check(fetch: () -> String = {
        AcademicRepository.download("${BuildConfig.SITE_ORIGIN}/app-release.json", connectTimeoutMs = 2_500).decodeToString()
    }): Boolean = withContext(Dispatchers.IO) {
        checking.withLock {
            if (pending.value == null && receipt.isFile) {
                pending.value = runCatching { read(receipt.readText()) }.getOrNull()
                    ?.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
            }
            val text: String
            val app: AppRelease
            try {
                text = fetch()
                app = read(text)
            } catch (e: CancellationException) { throw e }
            catch (_: IOException) { return@withLock false }
            catch (_: IllegalArgumentException) { return@withLock false }
            if (app.versionCode > (pending.value?.versionCode ?: BuildConfig.VERSION_CODE)) {
                pending.value = app
                try { receipt.replaceText(text) } catch (_: IOException) { /* The in-memory decision still applies. */ }
            }
            true
        }
    }
}
