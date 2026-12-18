package cn.studev.me

import cn.studev.device.DeviceRefreshWorker
import cn.studev.widget.WidgetRefreshWorker
import cn.studev.world.MorningRun
import cn.studev.world.RunWindow
import cn.studev.world.RunPlan
import cn.studev.world.window
import cn.studev.world.Courses
import cn.studev.world.LabChoices
import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.decodeFromJsonElement

@Serializable
data class RunSettings(val days: List<String> = emptyList(), val adjust: Int = 0, val on: Boolean? = null,
    val window: RunWindow? = null, val modified: String? = null)

@Serializable
data class TimetableEdits(
    val hidden: List<String> = emptyList(),
    val added: List<String> = emptyList(),
    /** A name of one's own for a course, by course identity. */
    val names: Map<String, String> = emptyMap(),
    /** Courses of one's own. */
    val custom: List<cn.studev.world.CustomCourse> = emptyList(),
) {
    val isEmpty get() = hidden.isEmpty() && added.isEmpty() && names.isEmpty() && custom.isEmpty()
}

/** Suggestions put aside and whether dragging a task has been explained, as hints in web/campus/world/preferences.ts. */
@Serializable
data class TaskHints(val setAside: List<String> = emptyList(), val dragTold: Boolean = false)

@Serializable data class ExamVisit(val baseline: String, val opened: String? = null)

data class PersonalSettings(
    val klass: String? = null,
    val campus: String? = null,
    val theme: String = "system",
    val calendar: Boolean = false,
    val reminders: Boolean = false,
    val leadMinutes: Int = 15,
    val navigationGuidanceShown: Boolean = false,
    val navigationGuidancePending: Boolean = false,
    val reminderGuidanceShown: Boolean = false,
    /** The map ball has turned once and said what it does. */
    val ballHinted: Boolean = false,
    val timetable: Map<String, TimetableEdits> = emptyMap(),
    val examAttendance: Map<String, Map<String, Boolean>> = emptyMap(),
    val calendarExams: Boolean = false,
    val calendarTasks: Boolean = false,
    val runs: Map<String, RunSettings> = emptyMap(),
    val calendarRun: Boolean = false,
    /** What the home-screen widget shows: "auto" follows its size. */
    val widgetView: String = "auto",
    val examVisits: Map<String, ExamVisit> = emptyMap(),
    /** When exams written to the phone's calendar remind, as keys of Exams.REMINDERS. */
    val examReminders: List<String> = cn.studev.world.Exams.DEFAULT_REMINDERS,
    /** Which kind shows in front when things overlap, front first. */
    val hiddenLayers: List<String> = emptyList(),
    val layers: List<String> = cn.studev.world.CampusLine.LAYER_ORDER,
    val labs: LabChoices = LabChoices(),
    val events: Map<String, cn.studev.world.EventPreference> = emptyMap(),
    /** What the AI keeps in mind about this person. */
    val memory: cn.studev.ai.Memory = cn.studev.ai.Memory(),
    val hints: TaskHints = TaskHints(),
    /** When each part that goes with one to one's other devices last changed (CampusSettings.SECTIONS). */
    val modified: Map<String, String> = emptyMap(),
    val owner: String? = null,
) {
    fun scopedRun(term: String, rule: MorningRun): RunSettings {
        val saved = runs[term] ?: RunSettings()
        val days = saved.days.distinct().sorted().mapNotNull { runCatching { java.time.LocalDate.parse(it) }.getOrNull() }
        val words = intArrayOf(java.time.LocalDate.parse(rule.start).toEpochDay().toInt(), java.time.LocalDate.parse(rule.end).toEpochDay().toInt(),
            saved.adjust, *days.map { it.toEpochDay().toInt() }.toIntArray())
        require(cn.studev.world.core.studev_run_scope(words, words.size) == 1)
        return saved.copy(adjust = words[2], days = days.filterIndexed { index, _ -> words[index + 3] == 1 }.map { it.toString() })
    }
    fun runPlan(term: String, rule: MorningRun?, grade: Int?, preview: Boolean = false): RunPlan? {
        val current = scopedRun(term, rule ?: return null)
        if (!preview && !(current.on ?: (current.days.isNotEmpty() || rule.source.isNotBlank() && grade in 1..2))) return null
        return RunPlan(rule, current.days, current.adjust)
    }
    fun editRun(term: String, rule: MorningRun, change: (RunSettings) -> RunSettings): PersonalSettings {
        val edited = change(scopedRun(term, rule).copy(on = true, window = rule.window()))
        val outside = runs[term]?.days.orEmpty().filter { it < rule.start || it > rule.end }
        val next = edited.copy(days = (outside + edited.days).distinct().sorted(), adjust = edited.adjust.coerceIn(-200, 200),
            modified = cn.studev.world.Tasks.stamp(java.time.Instant.now()))
        return copy(runs = runs + (term to next))
    }
    fun timetableEdits(term: String): TimetableEdits = timetable[term] ?: TimetableEdits()
    fun examChoices(term: String?, klass: String?): Map<String, Boolean> =
        if (term == null || klass == null) emptyMap() else examAttendance[cn.studev.timetable.ExamAttendance.scope(term, klass)].orEmpty()
}

private val termPattern = Regex("^\\d{4}-\\d{4}-\\d$")
private fun sanitizeIds(ids: List<String>): List<String> =
    ids.map { it.trim() }.filter { it.isNotEmpty() && it.length < 120 }.distinct()

private fun sanitizeTimetable(raw: Map<String, TimetableEdits>): Map<String, TimetableEdits> = buildMap {
    for ((term, edits) in raw) {
        if (!termPattern.matches(term)) continue
        val names = edits.names.filter { (key, name) -> key.length < 200 && name.isNotBlank() }.mapValues { it.value.trim().take(60) }
        val custom = edits.custom.mapNotNull { item ->
            val days = item.days.filter { it in 1..7 }.distinct().sorted()
            val periods = item.periods.takeIf { it.size == 2 && it.all { period -> period in 1..14 } && it[0] <= it[1] }
            val weeks = item.weeks.filter { it in 1..30 }.distinct().sorted()
            if (item.name.isBlank() || days.isEmpty() || periods == null || weeks.isEmpty()) null
            else cn.studev.world.CustomCourse(item.id.take(60), item.name.trim().take(60), days, periods, weeks,
                item.room?.trim()?.takeIf { it.isNotEmpty() }?.take(60), item.teacher?.trim()?.takeIf { it.isNotEmpty() }?.take(40))
        }
        val next = TimetableEdits(sanitizeIds(edits.hidden), sanitizeIds(edits.added), names, custom)
        if (!next.isEmpty) put(term, next)
    }
}

private fun sanitizeAttendance(raw: Map<String, Map<String, Boolean>>) = raw.filterKeys {
    Regex("^\\d{4}-\\d{4}-\\d:[A-Z]\\d{6}(\\([A-Z]{2}\\))?$").matches(it)
}.mapValues { (_, choices) -> choices.filterKeys { it.isNotBlank() && it.length < 200 } }

internal fun Context.localSettings(name: String, owner: String) =
    getSharedPreferences(if (owner.isEmpty()) name else "$name-${android.net.Uri.encode(owner)}", Context.MODE_PRIVATE)

class CampusSettings(context: Context) {
    private val context = context.applicationContext
    private val account = cn.studev.account.Accounts.get(context)
    private val device = context.localSettings("campus-settings", "")
    private val tabs = MutableStateFlow(PrimaryTabs.load(device))
    val navigation = tabs.asStateFlow()
    fun setNavigation(next: PrimaryTabs) {
        tabs.value = next
        device.edit().putString("navigation", next.order.joinToString(",")).putStringSet("hidden-tabs", next.hidden).apply()
    }

    private fun loadRuns(store: android.content.SharedPreferences): Map<String, RunSettings> {
        store.getString("runs", null)?.let { return runCatching { json.decodeFromString<Map<String, RunSettings>>(it) }.getOrDefault(emptyMap()) }
        if (!store.contains("run-days") && !store.contains("run-term")) return emptyMap()
        val days = runCatching { Json.decodeFromString<List<String>>(store.getString("run-days", null) ?: "[]") }.getOrDefault(emptyList())
        val term = store.getString("run-term", null) ?: days.firstNotNullOfOrNull { runCatching { java.time.LocalDate.parse(it) }.getOrNull() }?.let {
            val year = it.year - if (it.monthValue < 8) 1 else 0
            "$year-${year + 1}-${if (it.monthValue in 2..7) 2 else 1}"
        }
        val plan = RunSettings(days, store.getInt("run-adjust", 0), if (store.contains("run-shown")) store.getBoolean("run-shown", false) else null)
        val plans = if (term != null) mapOf(term to plan) else emptyMap()
        store.edit().putString("runs", json.encodeToString(plans)).remove("run-term").remove("run-days").remove("run-adjust").remove("run-shown").apply()
        return plans
    }

    private fun load(owner: String?): PersonalSettings {
        val theme = device.getString("theme", "system")!!
        if (owner == null) return PersonalSettings(theme = theme)
        val store = context.localSettings("campus-settings", owner)
        val modified = store.getString("modified", null)?.let { runCatching { Json.decodeFromString<Map<String, String>>(it) }.getOrNull() }.orEmpty().filterKeys { it in SECTIONS }
        return PersonalSettings(
        owner = owner,
        klass = store.getString("class", null),
        // Older builds persisted the map's initial campus on every settings write.
        campus = store.getString("campus", null)?.takeIf { it != cn.studev.BuildConfig.DEFAULT_CAMPUS || "campus" in modified },
        theme = theme,
        calendar = store.getBoolean("calendar", false),
        reminders = store.getBoolean("reminders", false),
        leadMinutes = store.getInt("lead", 15),
        navigationGuidanceShown = store.getBoolean("navigation-guidance", false),
        navigationGuidancePending = store.getBoolean("navigation-guidance-pending", false),
        reminderGuidanceShown = store.getBoolean("reminder-guidance", false),
        ballHinted = store.getBoolean("ball-hinted", false),
        timetable = store.getString("timetable", null)?.let {
            runCatching { sanitizeTimetable(Json.decodeFromString<Map<String, TimetableEdits>>(it)) }.getOrDefault(emptyMap())
        } ?: emptyMap(),
        examAttendance = store.getString("exam-attendance", null)?.let {
            runCatching { sanitizeAttendance(Json.decodeFromString<Map<String, Map<String, Boolean>>>(it)) }.getOrDefault(emptyMap())
        } ?: emptyMap(),
        calendarExams = store.getBoolean("calendar-exams", false),
        calendarTasks = store.getBoolean("calendar-tasks", false),
        runs = loadRuns(store),
        calendarRun = store.getBoolean("calendar-run", false),
        widgetView = store.getString("widget-view", "auto")!!,
        examVisits = store.getString("exam-visits", null)?.let { Json.decodeFromString<Map<String, ExamVisit>>(it) }.orEmpty(),
        examReminders = store.getString("exam-reminders", null)?.let { Json.decodeFromString<List<String>>(it) } ?: cn.studev.world.Exams.DEFAULT_REMINDERS,
        // Only a whole ordering of every kind is kept: a partial one would leave some kind nowhere.
        hiddenLayers = store.getStringSet("hidden-layers", null)?.let { kinds -> cn.studev.world.CampusLine.LAYER_ORDER.filter { it in kinds } }.orEmpty(),
        layers = store.getString("layers", null)?.let { Json.decodeFromString<List<String>>(it) }?.takeIf { it.sorted() == cn.studev.world.CampusLine.LAYER_ORDER.sorted() } ?: cn.studev.world.CampusLine.LAYER_ORDER,
        labs = store.getString("labs", null)?.let { Json.decodeFromString<LabChoices>(it) } ?: LabChoices(),
        events = store.getString("events", null)?.let { Json.decodeFromString<Map<String, cn.studev.world.EventPreference>>(it) } ?: emptyMap(),
        memory = cn.studev.ai.Memory(store.getBoolean("memory-on", true), store.getString("memory", null).orEmpty()),
        hints = store.getString("hints", null)?.let { Json.decodeFromString<TaskHints>(it) } ?: TaskHints(),
        modified = modified,
        ).let(::initial)
    }
    private val _state = MutableStateFlow(load(account.presence.value.owner))
    val state = _state.asStateFlow()
    fun select(owner: String?) {
        if (_state.value.owner != owner) _state.value = load(owner)
    }
    /**
     * Settings changed here: each part that changed notes now as when, as writePreferences on the web. [adopt] writes
     * parts taken from another device as they came, their own times kept, so that taking them is not a change made here.
     */
    fun update(adopt: Boolean = false, change: (PersonalSettings) -> PersonalSettings) {
        val before = _state.value
        val owner = before.owner ?: return
        if (account.presence.value.owner != owner) return
        val store = context.localSettings("campus-settings", owner)
        val raw = change(before)
        if (raw.owner != owner) return
        if (raw.theme != before.theme) device.edit().putString("theme", raw.theme).apply()
        var next = raw.copy(timetable = sanitizeTimetable(raw.timetable), examAttendance = sanitizeAttendance(raw.examAttendance))
        if (!adopt) {
            val was = sections(before); val now = sections(next); val at = cn.studev.world.Tasks.stamp(java.time.Instant.now())
            next = next.copy(modified = next.modified + SECTIONS.filter { was[it] != now[it] }.associateWith { at })
        }
        store.edit().putString("class", next.klass).putString("campus", next.campus)
            .putBoolean("calendar", next.calendar).putBoolean("reminders", next.reminders).putInt("lead", next.leadMinutes)
            .putBoolean("navigation-guidance", next.navigationGuidanceShown)
            .putBoolean("navigation-guidance-pending", next.navigationGuidancePending)
            .putBoolean("reminder-guidance", next.reminderGuidanceShown)
            .putBoolean("ball-hinted", next.ballHinted)
            .putString("timetable", if (next.timetable.isEmpty()) null else Json.encodeToString(next.timetable))
            .putString("exam-attendance", if (next.examAttendance.isEmpty()) null else Json.encodeToString(next.examAttendance))
            .putBoolean("calendar-exams", next.calendarExams).putBoolean("calendar-tasks", next.calendarTasks).putString("events", Json.encodeToString(next.events))
            .putString("runs", json.encodeToString(next.runs)).putBoolean("calendar-run", next.calendarRun).putString("widget-view", next.widgetView).putString("exam-visits", Json.encodeToString(next.examVisits)).putString("exam-reminders", Json.encodeToString(next.examReminders)).putStringSet("hidden-layers", next.hiddenLayers.toSet()).putString("layers", Json.encodeToString(next.layers)).putString("labs", Json.encodeToString(next.labs)).putBoolean("memory-on", next.memory.on).putString("memory", next.memory.text).putString("hints", Json.encodeToString(next.hints)).putString("modified", Json.encodeToString(next.modified))
            .apply()
        _state.value = next
        WidgetRefreshWorker.refresh(context)
        // Settings changes are data changes too: rebuild the rolling reminder
        // window through the same worker used by boot/timezone restoration.
        DeviceRefreshWorker.enqueue(context)
    }
    fun update(change: (PersonalSettings) -> PersonalSettings) = update(false, change)

    companion object {
        /** The parts of one's settings that go with one, as SECTIONS in server/contract/merge.mjs. */
        val SECTIONS = listOf("class", "campus", "timetable", "examAttendance", "examReminders", "labs", "layers", "hiddenLayers", "events", "run", "hints")
        private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

        /** Choices made before sync existed travel too, without replacing a later explicit choice on another device. */
        fun initial(s: PersonalSettings): PersonalSettings {
            val defaults = sections(PersonalSettings()); val kept = sections(s)
            return s.copy(modified = s.modified + SECTIONS.filter { it !in s.modified && kept[it] != defaults[it] }.associateWith { "1970-01-01T00:00:00.000Z" })
        }

        /** Each part as the web keeps it in its preferences, so that either can take what the other wrote. */
        fun sections(s: PersonalSettings): Map<String, kotlinx.serialization.json.JsonElement> = mapOf(
            "class" to (s.klass?.let(::JsonPrimitive) ?: kotlinx.serialization.json.JsonNull),
            "campus" to JsonPrimitive(s.campus),
            "timetable" to json.encodeToJsonElement(s.timetable),
            "examAttendance" to json.encodeToJsonElement(s.examAttendance),
            "examReminders" to json.encodeToJsonElement(s.examReminders),
            "labs" to json.encodeToJsonElement(s.labs),
            "hiddenLayers" to json.encodeToJsonElement(s.hiddenLayers),
            "layers" to json.encodeToJsonElement(s.layers),
            "events" to json.encodeToJsonElement(s.events),
            "run" to if (s.runs.isEmpty()) kotlinx.serialization.json.JsonNull else json.encodeToJsonElement(s.runs),
            "hints" to (if (s.hints == TaskHints()) kotlinx.serialization.json.JsonNull else kotlinx.serialization.json.buildJsonObject { put("setAside", json.encodeToJsonElement(s.hints.setAside)); if (s.hints.dragTold) put("dragTold", JsonPrimitive(true)) }),
        )

        /** A part taken from another device into these settings; a part cleared there goes back to how it starts. */
        fun take(s: PersonalSettings, section: String, value: kotlinx.serialization.json.JsonElement): PersonalSettings {
            val none = value is kotlinx.serialization.json.JsonNull
            return when (section) {
                "class" -> s.copy(klass = if (none) null else (value as JsonPrimitive).content)
                "campus" -> s.copy(campus = if (none) null else (value as JsonPrimitive).content)
                "timetable" -> s.copy(timetable = if (none) emptyMap() else json.decodeFromJsonElement(value))
                "examAttendance" -> s.copy(examAttendance = if (none) emptyMap() else json.decodeFromJsonElement(value))
                "examReminders" -> s.copy(examReminders = if (none) cn.studev.world.Exams.DEFAULT_REMINDERS else json.decodeFromJsonElement(value))
                "labs" -> s.copy(labs = if (none) LabChoices() else json.decodeFromJsonElement(value))
                "hiddenLayers" -> s.copy(hiddenLayers = if (none) emptyList() else cn.studev.world.CampusLine.LAYER_ORDER.intersect(json.decodeFromJsonElement<List<String>>(value).toSet()).toList())
                "layers" -> s.copy(layers = if (none) cn.studev.world.CampusLine.LAYER_ORDER else json.decodeFromJsonElement<List<String>>(value).takeIf { it.sorted() == cn.studev.world.CampusLine.LAYER_ORDER.sorted() } ?: cn.studev.world.CampusLine.LAYER_ORDER)
                "events" -> s.copy(events = if (none) emptyMap() else json.decodeFromJsonElement(value))
                "run" -> s.copy(runs = if (none) emptyMap() else json.decodeFromJsonElement(value))
                "hints" -> s.copy(hints = if (none) TaskHints() else json.decodeFromJsonElement(value))
                else -> s
            }
        }
    }

    fun updateTimetable(term: String, change: (TimetableEdits) -> TimetableEdits) {
        update { current ->
            val updated = change(current.timetableEdits(term))
            current.copy(timetable = current.timetable + (term to updated))
        }
    }
    fun updateExamAttendance(term: String, klass: String, choices: Map<String, Boolean>) {
        update { current ->
            val scope = cn.studev.timetable.ExamAttendance.scope(term, klass)
            current.copy(examAttendance = current.examAttendance + (scope to (current.examAttendance[scope].orEmpty() + choices)))
        }
    }
}
