package cn.studev.timetable.personal

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import cn.studev.account.Accounts

private val fields = listOf("courses", "exams", "labs", "last")
@Serializable data class LocalPlan(val plan: Plan = Plan(), val revision: Int? = null, val pending: Set<String> = emptySet(), val owner: String = "") {
    val dirty get() = pending.isNotEmpty()
}
@Serializable data class Remote(val revision: Int, val plan: Plan?, val conflicts: Set<String> = emptySet())

// An absent field on first contact does not delete a record on another device.
internal fun LocalPlan.edits(term: String, conflict: Remote? = null, keepMine: Boolean = true, clear: Boolean = false): JsonObject {
    val encoded = Json.encodeToJsonElement(plan).jsonObject
    val dirty = if (revision == null) fields.filter(encoded::containsKey).toSet() else pending
    val send = if (keepMine) dirty else dirty - conflict?.conflicts.orEmpty()
    return buildJsonObject {
        put("term", term)
        if (clear || send.isNotEmpty()) {
            put("revision", conflict?.revision ?: revision ?: 0)
            put("changes", if (clear) JsonNull else JsonObject(send.associateWith { encoded[it] ?: JsonNull }))
        }
    }
}

class PlanStore(context: Context, private val term: String) {
    private val prefs = context.applicationContext.getSharedPreferences("personal", Context.MODE_PRIVATE)
    private val client = Accounts.get(context)
    private fun key(owner: String) = "${owner.ifEmpty { "guest" }}:$term"
    private fun get(owner: String): LocalPlan = prefs.getString(key(owner), null)?.let { Json.decodeFromString<LocalPlan>(it) } ?: LocalPlan(owner = owner)

    suspend fun read(): LocalPlan = withContext(Dispatchers.IO) { get(client.current()?.id.orEmpty()) }
    suspend fun save(before: LocalPlan, plan: Plan): LocalPlan {
        val pending = before.pending.toMutableSet()
        if (before.revision != null) {
            if (before.plan.courses != plan.courses) pending.add("courses")
            if (before.plan.exams != plan.exams) pending.add("exams")
            if (before.plan.labs != plan.labs) pending.add("labs")
            if (before.plan.last != plan.last) pending.add("last")
        }
        return replace(before, before.copy(plan = plan, pending = pending))
    }

    private suspend fun replace(before: LocalPlan, next: LocalPlan): LocalPlan = withContext(Dispatchers.IO) {
        check(client.current()?.id.orEmpty() == before.owner && get(before.owner) == before) { "日程已变化，请重新核对。" }
        val edit = prefs.edit()
        if (next.plan.empty && next.revision == null) edit.remove(key(before.owner))
        else edit.putString(key(before.owner), Json.encodeToString(next))
        check(edit.commit()) { "本机存储失败，未保存。" }
        next
    }

    suspend fun detach(local: LocalPlan) = replace(local, LocalPlan(local.plan, owner = local.owner))

    suspend fun adopt(local: LocalPlan, remote: Remote): LocalPlan {
        check(remote.conflicts.isEmpty())
        if (!local.dirty && local.revision == remote.revision) return local
        return replace(local, LocalPlan(remote.plan ?: Plan(), remote.revision, owner = local.owner))
    }
}
