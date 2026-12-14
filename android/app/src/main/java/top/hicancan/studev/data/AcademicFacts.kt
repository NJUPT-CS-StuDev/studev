package top.hicancan.studev.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** The current Android app, as the website's release manifest names it. */
@Serializable data class AppRelease(val versionName: String, val versionCode: Int)
@Serializable internal data class AppRuntime(val android: AppRelease)
internal const val CAMPUS_RELEASE_V5 = "campus-release-v5.json"
internal const val WAYFIND_FORMAT = "wayfind-graph/2"
internal const val SEARCH_FORMAT = "wasm-search-bundle-v6"
@Serializable internal data class CampusWireFormat(val format: String)
/**
 * What a check of the website found: the current app; the newer data, if any could be read; and whether
 * data was published that this app cannot read, which only a newer app can.
 */
class Discovery(val app: AppRelease?, val repository: AcademicRepository?, val unreadable: Boolean) {
    val appBehind get() = (app?.versionCode ?: 0) > top.hicancan.studev.BuildConfig.VERSION_CODE
}
// The global file is only application version metadata. Do not follow any campus entry it advertises.
internal fun appRuntime(text: String): AppRuntime = dataJson.decodeFromString<AppRuntime>(text)
internal fun campusReleaseEntry(host: String) = "${host.trimEnd('/')}/$CAMPUS_RELEASE_V5"
internal fun hasV5Address(version: String, mapBase: String): Boolean = version.startsWith("v5-")
    && runCatching { java.net.URI(mapBase).path?.startsWith("/space/v5-") == true }.getOrDefault(false)

@Serializable data class DataRelease(val version: String, val base: String, val built_at: String, val teaching: String, val exams: String? = null, val labs: String? = null, val rooms: String, val map_version: String? = null, val data_version: String? = null, val knowledge_version: String? = null,
    val map_base: String = "", val knowledge_base: String = "", val search_base: String = "", val search_stable_base: String? = null, val texts_base: String = "",
    /** The encodings of the binary resources; a release in others is one only a newer app can use. */
    val formats: ReleaseFormats, val core: List<String> = emptyList(),
    val all: List<String> = emptyList(), val bytes: Long? = null, val twin: TwinRelease)
@Serializable data class ReleaseFormats(val search: String, val twin: String, val wayfind: String) {
    internal fun supportsNativeV5() = search == SEARCH_FORMAT && twin == TwinFiles.FORMAT && wayfind == WAYFIND_FORMAT
}
@Serializable data class TwinRelease(val manifest: TwinResource, val pack: TwinResource)
@Serializable data class TwinResource(val url: String, val bytes: Long, val sha256: String)
@Serializable data class TeachingWeek(val week: Int, val start: String, val end: String)
@Serializable data class TeachingTerm(val term: String, val year: Int, val number: Int, val weeks: List<TeachingWeek>, val observed_at: String)
@Serializable data class TeachingPeriod(val period: Int, val start: String, val end: String, val part: String?)
@Serializable data class TeachingClass(val id: String, val name: String, val grade: String?, val college: String?, val major: String?, val campus: String?, val students: Int?, val practice: List<Practice>)
/** Coursework off the timetable (课程设计, 实践): its weeks, and its name as far as the data proves it. */
/** Published data files are read tolerantly: keys a newer release adds are ignored, never fatal. */
val dataJson = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }

@Serializable data class Practice(val name: String, val weeks: List<Int>, val text: String)
@Serializable data class Course(val code: String?, val name: String, val category: String?, val nature: String?, val credits: Double?, val hours: Double?, val hours_composition: String?, val assessment: String?, val exam: String?)
@Serializable data class CoursePlan(
    val id: String,
    val kind: String,
    val subtype: String,
    val names: List<String>,
    val aliases: List<String>,
    val source: String? = null,
    val teaching_class_ids: List<String> = emptyList(),
    val plans: List<JsonObject> = emptyList(),
    val requires: List<String> = emptyList(),
    val former: List<String> = emptyList(),
)
@Serializable data class InformationEntityFile(val schema_version: String, val kind: String, val items: List<JsonObject>)
@Serializable data class AgentEntity(val id: String, val kind: String, val subtype: String, val names: List<String>, val aliases: List<String>, val source: String? = null, val role: String? = null, val size: Int? = null, val enrolled: Int? = null, val capacity: Int? = null)
@Serializable data class AgentEntityFile(val schema_version: String, val kind: String, val items: List<AgentEntity>)
@Serializable data class Teacher(val id: String, val name: String, val title: String?, val role: String?, val weeks: List<Int>)
@Serializable data class TeachingGroup(val id: String, val name: String? = null, val size: Int? = null, val enrolled: Int? = null, val capacity: Int? = null)
@Serializable data class TeachingMeeting(val id: String, val course: Course, val teachers: List<Teacher>, val teaching_class: TeachingGroup, val campus: String?, val room: String?, val location: String? = null, val weekday: Int, val periods: List<Int>, val weeks: List<Int>, val method: String?, val classes: List<String>, val kind: String, val subtype: String)
@Serializable data class ClassSchedule(@SerialName("class") val klass: TeachingClass, val meetings: List<TeachingMeeting>)
@Serializable data class ExamCourse(val code: String?, val name: String)
@Serializable data class ExamReview(val reason: String, val options: List<String>)
@Serializable data class Exam(val id: String, val classes: List<String>, val course: ExamCourse, val teacher: String?, val campus: String?, val location: String, val room: String?, val date: String, val start: String, val end: String, val students: Int?, val note: String?, val source: String, val kind: String, val subtype: String, val review: ExamReview? = null) {
    val warning get() = if (review == null) "" else "待核对 · "
}
/** One lab sitting a laboratory centre scheduled: a course's project, on one date, over a run of periods. */
@Serializable data class Lab(val id: String, val classes: List<String>, val group: Int?, val course: ExamCourse, val project: String, val teachers: List<String>, val location: String, val place: String, val short: String, val room: String?, val week: Int, val weekday: Int, val periods: List<Int>, val date: String, val start: String, val end: String, val students: Int?, val source: String, val kind: String, val subtype: String)
@Serializable data class LabIndex(val classes: List<String>)
@Serializable data class ClassLabs(val labs: List<Lab>)
@Serializable data class ExamSource(val file: String, val url: String, val notice: String, val title: String, val published: String? = null)
@Serializable data class ExamVersion(val id: String, val observed: String?, val published: String, val baseline: Boolean, val files: List<ExamSource>)
@Serializable data class ExamIndex(val classes: List<String>, val sources: List<ExamSource>, val checked: String?, val history: List<ExamVersion>)
@Serializable data class ExamSlot(val date: String, val start: String, val end: String, val campus: String? = null, val location: String? = null, val teacher: String? = null, val students: Int? = null, val note: String? = null)
@Serializable data class ExamChange(val version: String, val observed: String?, @SerialName("class") val klass: String, val course: ExamCourse, val change: String, val before: List<ExamSlot>? = null, val after: List<ExamSlot>? = null)
@Serializable data class ClassExams(val exams: List<Exam>, val changes: List<ExamChange>)
/** How a class's exams came to be what they are: every change seen, the sheets they were read from,
 *  and when the teaching office's site was last looked at, published or not. */
@Serializable data class ExamRecord(val changes: List<ExamChange>, val sources: List<ExamSource>, val checked: String?, val history: List<ExamVersion>)
@Serializable data class Room(val id: String, val building: String, val floor: String, val number: String, val campus: String, val kinds: List<String>, val names: List<String>, val listed: Boolean = false, val seats: Int? = null, val exam_seats: Int? = null)
@Serializable data class Building(val id: String, val campus: String, val floors: List<String>)
@Serializable data class AcademicCampus(val id: String, val aliases: List<String>)
@Serializable data class RoomIndex(val term: String, val weeks: List<TeachingWeek>, val periods: List<TeachingPeriod>, val rooms: List<Room>, val buildings: List<Building>, val campuses: List<AcademicCampus>)
@Serializable data class RoomOccupant(val kind: String, val id: String, val course: String, val teachers: List<String>, val classes: List<String>, val periods: List<Int>)
@Serializable data class RoomDay(val date: String, val observed_at: String? = null, val week: Int, val weekday: Int, val free: Map<String, List<String>>? = null, val occupied: Map<String, List<RoomOccupant>>)
