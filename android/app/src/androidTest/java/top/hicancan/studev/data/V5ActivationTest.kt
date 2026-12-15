package top.hicancan.studev.data

import android.content.Context
import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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
                    "/app-release.json" -> """{"android":{"versionName":"5.0.0","versionCode":500},"campus_entry":"https://legacy.example/campus-release.json"}""".toByteArray()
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
            assertEquals(remote.version,discovered?.repository?.release?.version)
            assertEquals(false,discovered?.unreadable)
            val active = AcademicRepository.open(ctx)
            assertEquals(remote.version,active.release.version)
            val ready = checkNotNull(discovered?.repository)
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
            val discovered = AcademicRepository.discover(ctx,null) { address, _ ->
                when (URI(address).path) {
                    "/campus-release-v5.json" -> invalid.toByteArray()
                    "/app-release.json" -> """{"android":{"versionName":"5.0.0","versionCode":500}}""".toByteArray()
                    else -> error("No downloads are allowed for invalid v5 input")
                }
            }
            assertEquals(true,discovered?.unreadable)
            assertNull(discovered?.repository)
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
