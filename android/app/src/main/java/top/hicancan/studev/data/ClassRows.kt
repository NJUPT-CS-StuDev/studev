package top.hicancan.studev.data

import java.io.DataInputStream
import java.io.InputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A class projection reads only the indexed JSON records from the APK's shared arrays. */
internal class ClassRows(private val open: (String) -> InputStream) {
    private fun offsets(path: String, klass: String): IntArray =
        DataInputStream(open("$path.rows").buffered()).use { table ->
            var id = table.readUTF()
            while (id.isNotEmpty()) {
                val n = table.readInt()
                if (id == klass) return IntArray(n) { table.readInt() }
                require(table.skipBytes(4 * n) == 4 * n)
                id = table.readUTF()
            }
            IntArray(0)
        }

    suspend inline fun <reified T> read(path: String, klass: String): List<T> = withContext(Dispatchers.IO) {
        val ranges = offsets(path, klass)
        if (ranges.isEmpty()) return@withContext emptyList()
        DataInputStream(open("$path.json")).use { data ->
            var position = 0
            List(ranges.size / 2) { i ->
                val start = ranges[2 * i]
                val size = ranges[2 * i + 1]
                val gap = start - position
                require(data.skipBytes(gap) == gap)
                val row = ByteArray(size)
                data.readFully(row)
                position = start + size
                dataJson.decodeFromString<T>(row.decodeToString())
            }
        }
    }
}
