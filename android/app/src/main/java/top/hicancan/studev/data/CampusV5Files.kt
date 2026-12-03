package top.hicancan.studev.data

import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID

/** This edition never writes, reads or retires the older application's campus store. */
internal class CampusV5Files(filesDir: File) {
    private val root = filesDir.resolve("campus-v5")
    val active get() = root.resolve("release.json")
    val runtime get() = root.resolve("app.json")

    fun resource(base: String, relative: String): File =
        root.resolve(URI(base).path.trimStart('/') + "/" + relative)

    fun activate(receipt: String) {
        root.mkdirs()
        check(root.isDirectory)
        val pending = root.resolve("release.${UUID.randomUUID()}.pending")
        try {
            pending.writeText(receipt)
            Files.move(pending.toPath(),active.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)
        } finally {
            pending.delete()
        }
    }
}
