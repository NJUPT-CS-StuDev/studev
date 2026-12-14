package top.hicancan.studev.timetable.personal

import android.content.ContentResolver
import android.net.Uri
import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import top.hicancan.studev.data.AcademicRepository
import top.hicancan.studev.data.dataJson

internal interface ScheduleLibrary : Library {
    fun schedule_run(bytes: ByteArray, length: Int): Pointer?
    fun schedule_free(ptr: Pointer, length: Int)
}
private val reader by lazy { Native.load("studev_schedule", ScheduleLibrary::class.java) }

private inline fun <reified T> runSchedule(request: String, file: ByteArray = byteArrayOf()): T {
    val header = request.encodeToByteArray()
    val input = java.nio.ByteBuffer.allocate(4 + header.size + file.size).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        .putInt(header.size).put(header).put(file).array()
    val output = reader.schedule_run(input, input.size) ?: error("未能读取本人文件。")
    val length = output.getInt(0)
    val result = try { output.getByteArray(4, length).decodeToString() } finally { reader.schedule_free(output, length + 4) }
    if (result.startsWith("{\"error\":")) error(dataJson.parseToJsonElement(result).jsonObject.getValue("error").jsonPrimitive.content)
    return dataJson.decodeFromString<T>(result)
}

suspend fun parse(resolver: ContentResolver, uri: Uri, exams: Boolean, term: String, before: Plan): Plan = withContext(Dispatchers.IO) {
    val file = ByteArrayOutputStream()
    resolver.openInputStream(uri)?.use { source ->
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val n = source.read(buffer)
            if (n < 0) break
            require(file.size() + n <= 5 * 1024 * 1024) { "文件过大，请只导出本人的单学期记录。" }
            file.write(buffer, 0, n)
        }
    } ?: error("请重新选择个人文件。")
    val at = Instant.now().toString()
    val request = buildJsonObject { put("kind", if (exams) "exams" else "courses"); put("term", term) }.toString()
    if (exams) before.copy(exams = ExamsFile(at, runSchedule(request, file.toByteArray())))
    else before.copy(courses = CoursesFile(at, runSchedule(request, file.toByteArray())))
}

suspend fun AcademicRepository.project(plan: Plan): Projection = withContext(Dispatchers.Default) {
    if (!plan.imported) return@withContext Projection()
    val exams = if (plan.exams != null && release.exams != null) try {
        bytes("exams/${release.exams}/exams.json").decodeToString()
    } catch (_: IOException) { null } else null
    val checked = if (exams != null) try { examIndex()?.checked } catch (_: IOException) { null } else null
    val meetings = if (plan.courses != null) bytes("teaching/${release.teaching}/meetings.json").decodeToString() else "[]"
    val rows = plan.exams?.let { it.rows + it.added }.orEmpty()
    val request = """{"kind":"project","seats":${dataJson.encodeToString(rows)},"lessons":${dataJson.encodeToString(plan.courses?.rows.orEmpty())},"exams":$exams,"meetings":$meetings}"""
    runSchedule<Projection>(request).copy(checked = checked)
}
