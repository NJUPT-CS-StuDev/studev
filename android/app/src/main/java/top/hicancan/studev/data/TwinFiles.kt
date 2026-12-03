package top.hicancan.studev.data

import android.content.res.AssetFileDescriptor
import java.io.InputStream
import java.security.MessageDigest

internal class TwinFiles(
    val manifest: String,
    val openPack: () -> AssetFileDescriptor,
) {
    companion object {
        const val FORMAT = "njupt-twin/2"
        fun digest(input: InputStream): String {
            val hash = MessageDigest.getInstance("SHA-256")
            val block = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(block)
                if (n < 0) break
                hash.update(block, 0, n)
            }
            return hash.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
