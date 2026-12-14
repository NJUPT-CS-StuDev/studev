package top.hicancan.studev.timetable.personal

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import top.hicancan.studev.account.Accounts

private val fields = setOf("courses", "exams", "last")
@Serializable data class LocalPlan(val plan: Plan = Plan(), val revision: Int? = null, val pending: Set<String> = emptySet(), val owner: String = "") {
    val dirty get() = pending.isNotEmpty()
}
@Serializable data class Remote(val revision: Int, val plan: Plan?)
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

    suspend fun exchange(local: LocalPlan, write: Remote? = null, parts: Set<String> = fields): Remote {
        check(local.owner.isNotEmpty() && client.current()?.id == local.owner) { "请先登录当前账号。" }
        val input = buildJsonObject {
            put("account", local.owner); put("term", term)
            if (write != null) {
                put("revision", write.revision)
                put("changes", write.plan?.let {
                    val encoded = Json.encodeToJsonElement(it).jsonObject
                    JsonObject(parts.associateWith { key -> encoded[key] ?: JsonNull })
                } ?: JsonNull)
            }
        }
        return Json.decodeFromJsonElement(client.request("/sync/schedule", input, authenticated = true))
    }
    suspend fun adopt(local: LocalPlan, remote: Remote) =
        replace(local, LocalPlan(remote.plan ?: Plan(), remote.revision, owner = local.owner))
    suspend fun upload(local: LocalPlan, revision: Int) =
        adopt(local, exchange(local, Remote(revision, local.plan.takeUnless { it.empty })))
    suspend fun stop(local: LocalPlan) = replace(local, LocalPlan(local.plan, owner = local.owner))
    suspend fun clear(local: LocalPlan, revision: Int): LocalPlan {
        exchange(local, Remote(revision, null))
        return stop(local)
    }
    suspend fun refresh(local: LocalPlan): LocalPlan {
        val revision = local.revision ?: return local
        if (local.dirty) return adopt(local, exchange(local, Remote(revision, local.plan), local.pending))
        val remote = exchange(local)
        return if (remote.revision == revision) local else adopt(local, remote)
    }
}
