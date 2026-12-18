package cn.studev.world

import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import cn.studev.data.dataJson
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One native library for personal documents and numerical queries. No app object crosses the boundary. */
internal interface CampusCore : Library {
    fun studev_tones(words: IntArray, length: Int): Int
    fun studev_week_frame(words: IntArray, length: Int): Int
    fun studev_week_axis(words: IntArray, length: Int): Int
    fun studev_run(bytes: ByteArray, length: Int): Pointer?
    fun studev_free(ptr: Pointer, length: Int)
    fun studev_room_info(words: IntArray, length: Int): Int
    fun studev_place_scores(words: IntArray, length: Int): Int
    fun studev_hours(words: IntArray, length: Int): Int
    fun studev_run_scope(words: IntArray, length: Int): Int
    fun studev_run_window(words: IntArray, length: Int): Int
    fun studev_mornings(words: IntArray, length: Int): Int
    fun studev_class_exam(words: IntArray, length: Int): Int
    fun studev_exam_agenda(words: IntArray, length: Int): Int
    fun studev_slots(words: IntArray, length: Int): Int
    fun studev_visits(words: IntArray, length: Int): Int
    fun studev_history(words: IntArray, length: Int): Int
    fun studev_reminders(words: IntArray, length: Int): Int
    fun studev_calendar_layers(words: IntArray, length: Int): Int
    fun studev_layers(words: IntArray, length: Int): Int
    fun studev_rooms(words: IntArray, length: Int): Int
    fun studev_term_grid(words: IntArray, length: Int): Int
    fun studev_calendar(words: IntArray, length: Int): Int
    fun studev_lessons(words: IntArray, length: Int): Int
}
internal val core by lazy { Native.load("studev_core", CampusCore::class.java) }

internal inline fun <reified T> runSchedule(request: String, file: ByteArray = byteArrayOf()): T {
    val header = request.encodeToByteArray()
    val input = java.nio.ByteBuffer.allocate(4 + header.size + file.size).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        .putInt(header.size).put(header).put(file).array()
    val output = core.studev_run(input, input.size) ?: error("未能处理日程数据。")
    val length = output.getInt(0)
    val result = try { output.getByteArray(4, length).decodeToString() } finally { core.studev_free(output, length + 4) }
    if (result.startsWith("{\"error\":")) error(dataJson.parseToJsonElement(result).jsonObject.getValue("error").jsonPrimitive.content)
    return dataJson.decodeFromString<T>(result)
}
