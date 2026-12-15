package cn.studev.timetable.personal

import android.content.ContentResolver
import android.net.Uri
import cn.studev.world.core
import java.io.ByteArrayOutputStream
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import cn.studev.data.AcademicRepository
import cn.studev.data.TeachingMeeting
import cn.studev.data.Exam
import cn.studev.data.ExamPlaceTime
import cn.studev.data.ScheduleReads
import cn.studev.data.ScheduleSource
import cn.studev.data.dataJson

private inline fun <reified T> runSchedule(request: String, file: ByteArray = byteArrayOf()): T {
    val header = request.encodeToByteArray()
    val input = java.nio.ByteBuffer.allocate(4 + header.size + file.size).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        .putInt(header.size).put(header).put(file).array()
    val output = core.studev_run(input, input.size) ?: error("未能读取本人文件。")
    val length = output.getInt(0)
    val result = try { output.getByteArray(4, length).decodeToString() } finally { core.studev_free(output, length + 4) }
    if (result.startsWith("{\"error\":")) error(dataJson.parseToJsonElement(result).jsonObject.getValue("error").jsonPrimitive.content)
    return dataJson.decodeFromString<T>(result)
}

suspend fun parse(resolver: ContentResolver, uri: Uri, exams: Boolean, term: String, before: Plan): ImportDraft = withContext(Dispatchers.IO) {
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
    val request = buildJsonObject {
        put("kind", if (exams) "exams" else "courses")
        put("term", term)
        put("at", at)
        put("previous", dataJson.encodeToJsonElement(before))
    }.toString()
    runSchedule<ImportDraft>(request, file.toByteArray())
}

fun attend(previous: Plan, exams: List<Exam>, changes: Map<String, Boolean>): Plan =
    runSchedule(buildJsonObject {
        put("kind", "attend")
        put("previous", Json.encodeToJsonElement(previous))
        putJsonObject("choices") {
            for (exam in exams) {
                val attend = changes[exam.id] ?: continue
                putJsonObject(exam.id) {
                    put("attend", attend)
                    (exam.review?.revision ?: exam.revisit?.revision)?.let { put("revision", it) }
                }
            }
        }
    }.toString())

fun forgetExams(previous: Plan): Plan = runSchedule(buildJsonObject {
    put("kind", "forgetexams")
    put("previous", Json.encodeToJsonElement(previous))
}.toString())

suspend fun manual(term: String, previous: Plan, index: Int? = null, seat: Seat? = null): Plan = withContext(Dispatchers.Default) {
    runSchedule(buildJsonObject {
        put("kind", "manual")
        put("term", term)
        put("previous", Json.encodeToJsonElement(previous))
        index?.let { put("index", it) }
        seat?.let { put("seat", Json.encodeToJsonElement(it)) }
    }.toString())
}

suspend fun review(term: String, previous: Plan, exam: Exam, slot: ExamPlaceTime?): Plan = withContext(Dispatchers.Default) {
    runSchedule(buildJsonObject {
        put("kind", "review")
        put("term", term)
        put("previous", Json.encodeToJsonElement(previous))
        put("id", exam.id)
        if (slot != null) {
            val choice = ExamConfirmation(Instant.now().toString(), requireNotNull(exam.review).revision, slot)
            put("choice", Json.encodeToJsonElement(choice))
        }
    }.toString())
}

suspend fun related(meetings: List<TeachingMeeting>, exams: List<Exam>, catalog: List<Exam>? = null): Related =
    withContext(Dispatchers.Default) {
        runSchedule(buildJsonObject {
            put("kind", "related")
            put("meetings", dataJson.encodeToJsonElement(meetings))
            put("exams", dataJson.encodeToJsonElement(exams))
            catalog?.let { put("catalog", dataJson.encodeToJsonElement(it)) }
        }.toString())
    }

suspend fun AcademicRepository.project(plan: Plan, reads: ScheduleReads = ScheduleReads(), reference: List<Exam> = emptyList()): Projection = withContext(Dispatchers.Default) {
    if (!plan.imported) return@withContext Projection()
    suspend fun records(path: String) = decode(path) { body ->
        require(body.trimStart().startsWith('['))
        body
    }
    val exams = if (plan.exams != null) examTerm?.let { term ->
        reads.read(ScheduleSource.ExamLinks) { records("exams/$term/exams.json") }
    } else null
    val checked = if (exams != null) reads.read(ScheduleSource.ExamLinks) { examIndex()?.checked } else null
    val meetings = if (plan.courses != null)
        reads.read(ScheduleSource.CourseLinks) { records("teaching/${release.teaching}/meetings.json") }
    else null
    val personal = plan.exams ?: ExamPlan(rows = emptyList())
    val request = """{"kind":"project","personal":${dataJson.encodeToString(personal)},"reference":${dataJson.encodeToString(reference)},"lessons":${dataJson.encodeToString(plan.courses?.rows.orEmpty())},"exams":$exams,"meetings":${meetings ?: "[]"}}"""
    runSchedule<Projection>(request).copy(checked = checked)
}
