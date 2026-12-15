package cn.studev.data

import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID

/** The active receipt and all assets share one campus snapshot namespace. */
internal class CampusV5Files(filesDir: File) {
    private val root = filesDir.resolve("campus-v5")
    val active get() = root.resolve("release.json")

    fun resource(base: String, relative: String): File =
        root.resolve(URI(base).path.trimStart('/') + "/" + relative)

    fun activate(receipt: String) = active.replaceText(receipt)
}

/** An interrupted write leaves the previous complete document in place. */
internal fun File.replaceText(content: String) {
    val directory = requireNotNull(parentFile)
    directory.mkdirs()
    val pending = directory.resolve("$name.${UUID.randomUUID()}.pending")
    try {
        pending.writeText(content)
        Files.move(pending.toPath(),toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)
    } finally {
        pending.delete()
    }
}
