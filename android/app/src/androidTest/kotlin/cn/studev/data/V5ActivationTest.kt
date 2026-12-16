package cn.studev.data

import android.content.Context
import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.world.CalendarFile
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.ConcurrentLinkedQueue
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class V5ActivationTest {
    @Test fun calendarAndGuideActivateTogetherAcrossEditsRestartAndWithdrawal() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val files = kotlin.io.path.createTempDirectory(base.cacheDir.toPath(), "guide-").toFile()
        val ctx = object : ContextWrapper(base) {
            override fun getFilesDir(): File = files
            override fun getApplicationContext(): Context = this
        }
        val bundled = AcademicRepository.bundled(ctx)
        val release = bundled.release
        val calendar = CalendarFile(bundled.calendar(), bundled.guide, mapOf("classHint" to "新版说明"))
        fun encode(guide: CampusGuide) = dataJson.encodeToString(CalendarFile.serializer(), calendar.copy(guide = guide))
        suspend fun publish(step: Int, body: String, onCalendarRequest: () -> Unit = {}): AcademicRepository {
            val version = "v5-guide-$step"
            val next = release.copy(version = version, base = "/data/$version",
                built_at = java.time.Instant.parse(release.built_at).plusSeconds(step.toLong()).toString())
            return checkNotNull(AcademicRepository.discover(ctx, null) { address, _ ->
                val path = URI(address).path
                when (path) {
                    "/campus-release-v5.json" -> dataJson.encodeToString(DataRelease.serializer(), next).toByteArray()
                    "${next.base}/calendar.json" -> {
                        onCalendarRequest()
                        body.toByteArray()
                    }
                    else -> {
                        require(path.startsWith(next.base + "/"))
                        base.assets.open("data/" + path.removePrefix(next.base + "/")).use { it.readBytes() }
                    }
                }
            })
        }
        try {
            val first = bundled.guide.copy(notices = mapOf(release.teaching to listOf("第一次公告")))
            assertEquals(first, publish(1, encode(first)).guide)
            val edit = first.copy(notices = mapOf(release.teaching to listOf("修订公告", "第二段")),
                courses = listOf("新导入指引"), short_courses = mapOf("操作系统基础" to "新版简称"))
            assertEquals(edit, publish(2, encode(edit)).guide)
            val reopened = AcademicRepository.open(ctx)
            val terms = reopened.stored.calendar()
            assertEquals(calendar.terms, terms)
            assertEquals(edit, reopened.guide)
            assertEquals(calendar.help, reopened.help)
            terms.forEach { assertSame(reopened.guide, reopened.forSemester(it).guide) }
            val invalid = encode(edit).replace(edit.registrar.url, "https://not-njupt.edu.cn/")
            assertTrue(runCatching { publish(3, invalid) }.isFailure)
            assertEquals(reopened.release, AcademicRepository.open(ctx).release)
            val withdrawn = edit.copy(notices = emptyMap())
            val revised = dataJson.encodeToString(CalendarFile.serializer(), calendar.copy(guide = withdrawn, help = emptyMap()))
            val disk = CampusV5Files(files)
            val previous = disk.active.readText()
            val latest = publish(4, revised)
            assertEquals(withdrawn, latest.guide)
            // Replay a second writer's verified, atomic commit during the older download.
            // Both receipts and all their assets came from real activation above.
            val withdrawal = disk.active.readText()
            disk.activate(previous)
            val late = publish(3, encode(edit)) { disk.activate(withdrawal) }
            assertEquals(latest.release.version, late.release.version)
            assertEquals(withdrawn, late.guide)
            assertTrue(late.help.isEmpty())
            assertEquals(withdrawal, disk.active.readText())
            val offline = AcademicRepository.open(ctx, onDownload = { error("离线重开不得下载") }).stored
            offline.calendar()
            assertEquals(withdrawn, offline.guide)
            assertTrue(offline.help.isEmpty())
            assertEquals(calendar.help, reopened.help)
            assertEquals(edit, reopened.guide)
            // A delayed parser must not delete the good bytes another reader just restored.
            val file = disk.resource(offline.release.base, "calendar.json")
            file.replaceText(invalid)
            val badRead = runCatching {
                offline.decode("calendar.json") { stale ->
                    file.replaceText(revised)
                    dataJson.decodeFromString(CalendarFile.serializer(), stale)
                }
            }
            assertTrue(badRead.exceptionOrNull() is IllegalArgumentException)
            assertEquals(withdrawn, AcademicRepository.open(ctx).guide)
            // A saved release can be newer than the APK but lack the required edition after an upgrade.
            val oldCalendar = CampusV5Files(files).resource(offline.release.base, "calendar.json")
            oldCalendar.writeText("""{"terms":[]}""")
            val upgraded = AcademicRepository.open(ctx, onDownload = { error("旧校历升级须能离线完成") })
            assertEquals(bundled.release, upgraded.release)
            assertEquals(bundled.guide, upgraded.guide)
            assertEquals(bundled.help, upgraded.help)
        } finally {
            files.deleteRecursively()
        }
    }

    @Test fun remoteV5ActivationPreservesLegacyReceiptAndAssets() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val files = kotlin.io.path.createTempDirectory(base.cacheDir.toPath(),"activation-").toFile()
        val ctx = object : ContextWrapper(base) {
            override fun getFilesDir(): File = files
            override fun getApplicationContext(): Context = this
        }
        fun write(path: String, bytes: ByteArray) = files.resolve(path).apply {
            parentFile!!.mkdirs(); writeBytes(bytes)
        }
        fun digest(file: File) = MessageDigest.getInstance("SHA-256").digest(file.readBytes())
        try {
            val oldIndex = write("campus/release.json","""{"version":"r-4.5","formats":{"wayfind":"wayfind-graph/1"}}""".toByteArray())
            val oldGraph = write("campus/space/map-4.5/仙林/network.json","""{"format":"wayfind-graph/1"}""".toByteArray())
            val oldArchive = write("campus/r-4.5__app/untouched.txt",byteArrayOf(0,127,-1))
            val previous = listOf(oldIndex,oldGraph,oldArchive).associateWith(::digest)
            val bundled = base.assets.open("data/release.json").bufferedReader().use { dataJson.decodeFromString<DataRelease>(it.readText()) }
            assertTrue(bundled.formats.supportsNativeV5())
            val remoteMap = "/space/v5-online-map"
            val archivedPair = bundled.twin
            val remote = bundled.copy(built_at = java.time.Instant.parse(bundled.built_at).plusSeconds(1).toString(), version = "v5-online-fixture", base = "/data/v5-online-fixture", map_base = remoteMap,
                twin = archivedPair.copy(
                    manifest = archivedPair.manifest.copy(url = "$remoteMap/仙林/twin/manifest.json"),
                    pack = archivedPair.pack.copy(url = "$remoteMap/仙林/twin/twin.pack"),
                ))
            val announced = dataJson.encodeToString(DataRelease.serializer(),remote).toByteArray()
            val requests = ConcurrentLinkedQueue<String>()
            val discovered = AcademicRepository.discover(ctx,null) { address, _ ->
                val path = URI(address).path
                requests.add(path)
                when (path) {
                    "/campus-release-v5.json" -> announced
                    else -> {
                        val asset = when {
                            path.startsWith(remote.base + "/") -> path.removePrefix(remote.base + "/")
                            path.startsWith("$remoteMap/") -> "space/" + path.removePrefix("$remoteMap/")
                            else -> error("Unexpected network request: $path")
                        }
                        base.assets.open("data/$asset").use { it.readBytes() }
                    }
                }
            }
            assertEquals(remote.version,discovered?.release?.version)
            val active = AcademicRepository.open(ctx)
            assertEquals(remote.version,active.release.version)
            val ready = checkNotNull(discovered)
            val graph = ready.bytes("space/仙林/network.json")
            assertTrue(graph.decodeToString().contains("wayfind-graph/2"))
            ready.twinFiles().openPack().use { assertEquals(archivedPair.pack.bytes,it.length) }
            assertTrue(files.resolve("campus-v5/space/v5-online-map/仙林/network.json").isFile)
            assertTrue(files.resolve("campus-v5/release.json").isFile)
            assertTrue(files.resolve("campus-v5/data/v5-online-fixture/rooms/index.json").isFile)
            assertTrue(requests.contains("/campus-release-v5.json"))
            assertFalse(requests.contains("/campus-release.json"))
            previous.forEach { (file,hash) -> assertArrayEquals(file.path,hash,digest(file)) }
        } finally {
            files.deleteRecursively()
        }
    }
    @Test fun invalidV5DoesNotReadAValidLookingLegacyReceipt() = runBlocking {
        val base = InstrumentationRegistry.getInstrumentation().targetContext
        val files = kotlin.io.path.createTempDirectory(base.cacheDir.toPath(),"invalid-v5-").toFile()
        val ctx = object : ContextWrapper(base) {
            override fun getFilesDir(): File = files
            override fun getApplicationContext(): Context = this
        }
        try {
            val packaged = base.assets.open("data/release.json").bufferedReader().use {
                dataJson.decodeFromString<DataRelease>(it.readText())
            }
            val poison = packaged.copy(version = "v5-legacy-poison", base = "/data/v5-legacy-poison")
            // A format-valid marker in the old directory would be accepted if a fallback probed it.
            val legacy = files.resolve("campus/release.json").apply {
                parentFile!!.mkdirs(); writeText(dataJson.encodeToString(DataRelease.serializer(),poison))
            }
            val oldBytes = legacy.readBytes()
            val invalid = dataJson.encodeToString(DataRelease.serializer(),
                packaged.copy(formats = packaged.formats.copy(wayfind = "wayfind-graph/1")))
            val rejectedManifest = runCatching { AcademicRepository.discover(ctx,null) { address, _ ->
                when (URI(address).path) {
                    "/campus-release-v5.json" -> invalid.toByteArray()
                    else -> error("No downloads are allowed for invalid v5 input")
                }
            } }.exceptionOrNull()
            assertTrue(rejectedManifest is IllegalArgumentException)
            assertFalse(CampusV5Files(files).active.exists())
            val rejected = runCatching { AcademicRepository.open(ctx) { invalid } }.exceptionOrNull()
            assertTrue(rejected is IllegalArgumentException)
            val bundled = AcademicRepository.open(ctx)
            assertEquals(packaged.version,bundled.release.version)
            assertTrue(bundled.bytes("space/仙林/network.json").decodeToString().contains("wayfind-graph/2"))
            assertArrayEquals(oldBytes,legacy.readBytes())
        } finally {
            files.deleteRecursively()
        }
    }

}
