package cn.studev.me

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*
import cn.studev.account.AccountClient
import cn.studev.world.Task
import cn.studev.world.Tasks

import android.content.Context
import cn.studev.timetable.personal.*
import cn.studev.design.SyncCopy
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable

@Serializable data class SyncActivity(val at: String, val client: String? = null, val actions: List<String>)
data class Dispute(val term: String, val local: LocalPlan, val remote: Remote)
data class Progress(val owner: String = "", val status: String = "off", val activity: SyncActivity? = null, val conflict: Dispute? = null) {
    val enabled get() = status != "off"
    val label get() = SyncCopy.labels.getValue(status)
}

/** One decision and one exchange for this account. Previewing a file never submits it. */
@OptIn(FlowPreview::class)
class Sync(private val context: Context, private val store: TaskStore, private val settings: CampusSettings,
    private val client: AccountClient, scope: CoroutineScope, private val reload: () -> Unit) {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    private val updates = MutableStateFlow(Progress())
    val progress = updates.asStateFlow()
    private var term = ""
    private var terms = emptyList<String>()
    private var selected: LocalPlan? = null
    private var adopted: List<Task>? = null
    private var adoptedSettings: PersonalSettings? = null
    private var known: JsonElement? = null
    private var foreground = false
    private val resumed = MutableStateFlow(0L)
    private var syncedResume = -1L
    private var choice: Boolean? = null
    private var clear = false
    private var generation = 0L
    private fun prefs(owner: String) = context.localSettings("sync", owner)

    fun resume() { foreground = true; retry() }
    fun pause() { foreground = false }
    fun retry() { resumed.value++ }
    fun select(term: String, local: LocalPlan, published: List<String>) {
        val owner = local.owner
        if (owner != updates.value.owner) {
            generation++
            known = null
            val prior = prefs(owner)
            val on = owner.isNotEmpty() && prior.getBoolean("enabled", false)
            val last = prior.getString("activity", null)?.let { json.decodeFromString<SyncActivity>(it) }
            updates.value = Progress(owner, if (on) "pending" else "off", last)
        }
        val year = (published + term).distinct()
        val changed = this.term != term || selected != local || year != terms
        terms = year
        this.term = term
        selected = local
        if (changed) {
            choice = null
            clear = false
            if (updates.value.enabled) {
                updates.value = updates.value.copy(status = "pending", conflict = null)
                retry()
            }
        }
    }
    fun toggle(user: String, on: Boolean) {
        if (!current(user)) return
        generation++
        prefs(user).edit().putBoolean("enabled", on).apply()
        updates.value = updates.value.copy(status = if (on) "pending" else "off", conflict = null)
        choice = null
        clear = false
        if (on) retry()
    }
    fun resolve(dispute: Dispute, mine: Boolean) {
        if (updates.value.conflict != dispute || updates.value.status != "conflict") return
        choice = mine
        retry()
    }
    fun clearTerm(id: String, before: LocalPlan) {
        if (updates.value.status != "ok" || term != id || selected != before) return
        clear = true
        retry()
    }
    private fun current(user: String) = user.isNotEmpty() && updates.value.owner == user &&
        client.presence.value.owner == user && store.owner == user && settings.state.value.owner == user

    init {
        scope.launch {
            runCatching { client.current() }.onFailure { if (it is CancellationException) throw it }
            combine(store.all, settings.state, client.presence, resumed) { tasks, mine, presence, resume ->
                Triple(tasks, mine, presence.user) to resume
            }.debounce(900).collect { (state, resume) ->
                val (tasks, mine, user) = state
                if (user != null && updates.value.enabled && current(user.id) &&
                    (resume != syncedResume || tasks !== adopted || mine !== adoptedSettings)) run(user.id, resume)
            }
        }
    }

    private suspend fun run(user: String, resume: Long) {
        val epoch = generation
        val local = selected ?: return
        val semester = term
        val year = terms
        fun valid() = epoch == generation && current(user) && selected == local && term == semester && terms == year && updates.value.enabled
        if (!valid() || local.owner != user) return
        val decision = choice
        val removing = clear
        choice = null
        clear = false
        val conflict = updates.value.conflict?.takeIf { decision != null }
        updates.value = updates.value.copy(status = "busy")
        try {
            val stores = (if (removing) listOf(semester) else year).associateWith { PlanStore(context, it) }
            val plans = stores.mapValues { (id, state) -> if (id == semester) local else state.read() }
            if (!valid() || plans.values.any { it.owner != user }) return
            if (conflict != null && plans[conflict.term] != conflict.local) { retry(); return }
            val sent = store.all.value
            val mine = settings.state.value
            val result = client.request("/sync", buildJsonObject {
                put("account", user)
                put("client", "android")
                put("tasks", json.encodeToJsonElement(sent))
                put("settings", partsOf(mine))
                put("schedules", JsonArray(plans.map { (id, before) ->
                    before.edits(id, conflict?.takeIf { it.term == id }?.remote, decision != false, removing)
                }))
                known?.let { put("known", it) }
            }, authenticated = true, foreground = foreground)
            if (!valid()) return
            val replies = json.decodeFromJsonElement<Map<String, Remote>>(result.getValue("schedules"))
            check(plans.keys == replies.keys)
            val activity = result["activity"]?.let { json.decodeFromJsonElement<SyncActivity>(it) }
            val theirs = json.decodeFromJsonElement<List<Task>>(result.getValue("tasks")).map(Tasks::sanitize)
            var mismatch: Dispute? = null
            var next = local
            for ((id, before) in plans) {
                if (!valid()) return
                val remote = replies.getValue(id)
                val state = stores.getValue(id)
                val after = when {
                    removing -> state.detach(before)
                    remote.conflicts.isNotEmpty() -> {
                        if (mismatch == null) mismatch = Dispute(id, before, remote)
                        before
                    }
                    else -> state.adopt(before, remote)
                }
                if (id == semester) next = after
            }
            if (!valid()) return
            known = result["known"]
            val now = store.all.value
            val merged = Tasks.merge(now, theirs)
            if (merged.size != now.size || merged.any { task -> now.none { it.id == task.id && it.modified == task.modified } })
                store.adopt(merged)
            adopted = if (now === sent) store.all.value else null
            val current = settings.state.value
            val taken = taken(current, result["settings"] as? JsonObject ?: JsonObject(emptyMap()))
            if (taken != null) settings.update(adopt = true) { taken }
            adoptedSettings = if (current === mine) settings.state.value else null
            prefs(user).edit().putString("activity", result["activity"]?.toString()).apply()
            syncedResume = resume
            selected = next
            updates.value = Progress(user, if (mismatch == null) "ok" else "conflict", activity, mismatch)
            if (removing) toggle(user, false)
            if (taken != null || next != local) reload()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            if (valid()) updates.value = updates.value.copy(status = "error")
        }
    }

    companion object {
        /** The parts of one's settings that have changed at some time, as they go to the platform, as settingsOf on the web. */
        fun partsOf(s: PersonalSettings): JsonObject {
            val sections = CampusSettings.sections(s)
            return JsonObject(CampusSettings.SECTIONS.filter { it in s.modified }.associateWith { section -> buildJsonObject { put("value", sections.getValue(section)); put("modified", s.modified.getValue(section)) } })
        }
        /** Settings with the parts that changed later elsewhere taken in, or null when none did, as settingsTaken on the web. */
        fun taken(s: PersonalSettings, merged: JsonObject): PersonalSettings? {
            var next: PersonalSettings? = null
            for (section in CampusSettings.SECTIONS) {
                val part = merged[section] as? JsonObject ?: continue
                val at = part["modified"]?.jsonPrimitive?.contentOrNull ?: continue
                if (at < (s.modified[section] ?: "")) continue
                if (at == s.modified[section] && part["value"] == CampusSettings.sections(s)[section]) continue
                val base = next ?: s
                next = CampusSettings.take(base, section, part["value"] ?: JsonNull).let { it.copy(modified = it.modified + (section to at)) }
            }
            return next
        }
        /** Settings, part by part, as mergeSettings in merge.mjs: the later change of each part wins. */
        fun mergeSettings(mine: JsonObject, theirs: JsonObject): JsonObject = JsonObject(CampusSettings.SECTIONS.mapNotNull { section ->
            val left = mine[section] as? JsonObject; val right = theirs[section] as? JsonObject
            val kept = when { left == null -> right; right == null -> left; right.getValue("modified").jsonPrimitive.content > left.getValue("modified").jsonPrimitive.content -> right; else -> left }
            kept?.let { section to it }
        }.toMap())
    }
}
