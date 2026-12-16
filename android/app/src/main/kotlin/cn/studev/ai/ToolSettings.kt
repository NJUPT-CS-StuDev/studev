package cn.studev.ai

import cn.studev.design.AssistantCopy

import dev.linen.ui.Disclosure
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Linen
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.TextAction
import dev.linen.ui.Toggle
import dev.linen.ui.ToggleRow
import dev.linen.ui.Field
import dev.linen.ui.Notice
import dev.linen.ui.ConfirmDialog
import dev.linen.ui.ProgressLine
import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*
import cn.studev.app.*

internal fun toolName(definition: JsonObject): String = definition.getValue("function").jsonObject.getValue("name").jsonPrimitive.content

internal object CampusToolPreferences {
    private const val DISABLED = "disabledCampus"

    fun store(context: Context): SharedPreferences = context.getSharedPreferences("ai_tools", Context.MODE_PRIVATE)

    fun disabled(store: SharedPreferences): Set<String> = store.getStringSet(DISABLED, emptySet()).orEmpty()

    fun save(store: SharedPreferences, disabled: Set<String>) { store.edit().putStringSet(DISABLED, disabled).apply() }
}

@Composable internal fun CampusToolsSheet(store: SharedPreferences, remoteStore: SharedPreferences, onClose: () -> Unit) {
    val context = LocalContext.current
    val groups = remember(context) {
        context.assets.open("world/tool-menu.json").bufferedReader().use { Json.parseToJsonElement(it.readText()).jsonArray }
    }
    var disabled by remember(store) { mutableStateOf(CampusToolPreferences.disabled(store).toSet()) }
    var opened by remember { mutableStateOf<String?>(null) }
    var servers by remember(remoteStore) { mutableStateOf(RemoteMcpPreferences.read(remoteStore)) }
    var editing by remember { mutableStateOf<RemoteServer?>(null) }
    fun enable(id: String, on: Boolean) {
        disabled = if (on) disabled - id else disabled + id
        CampusToolPreferences.save(store, disabled)
    }
    fun save(server: RemoteServer) {
        servers = if (servers.any { it.id == server.id }) servers.map { if (it.id == server.id) server else it } else servers + server
        RemoteMcpPreferences.save(remoteStore, servers)
    }
    val editor = editing
    if (editor != null) {
        RemoteServerEditor(editor, servers.any { it.id == editor.id }, { editing = null }, {
            save(it)
            editing = null
        }) {
            servers = servers.filter { it.id != editor.id }
            RemoteMcpPreferences.save(remoteStore, servers)
            editing = null
        }
        return
    }
    PlainSheet(AssistantCopy.tools, onClose) {
        Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState())) {
            Plain(AssistantCopy.campusTools, 14.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(vertical = 10.dp))
            for (group in groups) {
                val entry = group.jsonObject
                val label = entry.getValue("label").jsonPrimitive.content
                val tools = entry.getValue("tools").jsonObject
                val count = tools.keys.count { it !in disabled }
                Disclosure(label, opened == label, note = "$count 项已启用") { opened = if (it) label else null }
                if (opened == label) for ((id, name) in tools) {
                    val on = id !in disabled
                    ToggleRow(name.jsonPrimitive.content, on) { enable(id, it) }
                }
            }
            Plain(AssistantCopy.externalTools, 14.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(top = 18.dp, bottom = 8.dp))
            for (server in servers) {
                val detail = if (server.enabled) "已启用 · ${server.tools.size} 项只读工具" else "已停用"
                KeyRow(null, server.name, detail,
                    trailing = { Toggle(server.enabled) { on -> if (on && server.tools.isEmpty()) editing = server else save(server.copy(enabled = on)) } },
                    onClick = { editing = server })
            }
            TextAction(AssistantCopy.addExternal, { editing = RemoteServer(UUID.randomUUID().toString()) })
        }
    }
}

@Composable private fun RemoteServerEditor(
    original: RemoteServer, existing: Boolean, onBack: () -> Unit, save: (RemoteServer) -> Unit, remove: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var source by remember(original.id) { mutableStateOf(original) }
    var connecting by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    val valid = source.name.isNotBlank() && RemoteMcp.endpoint(source.url) != null
    fun changed(next: RemoteServer) { source = next; notice = "" }
    fun candidate(): RemoteServer {
        val clean = source.copy(name = source.name.trim(), url = source.url.trim(), key = source.key.trim())
        return if (clean.url == original.url && clean.key == original.key) clean else clean.copy(enabled = false, tools = emptyList())
    }
    PlainSheet(if (existing) AssistantCopy.externalTools else AssistantCopy.addExternal, onBack, back = onBack, backLabel = "返回") {
        Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Field(source.name, "名称", { changed(source.copy(name = it.take(60))) }, enabled = !connecting)
            Field(source.url, "HTTPS 地址", { next ->
                val url = next.take(2_048)
                changed(source.copy(url = url, key = if (url.trim() == source.url.trim()) source.key else ""))
            }, enabled = !connecting,
                problem = if (source.url.isNotBlank() && RemoteMcp.endpoint(source.url) == null) "请输入有效的 HTTPS 地址" else null)
            Field(source.key, "访问密钥（可选）", { changed(source.copy(key = it.take(2_048))) }, enabled = !connecting, password = true)
            Plain("开启后，工具会收到请求里的内容，当前模型会看到工具返回的结果。", 12.sp, Ink.muted, lineHeight = 18.sp)
            if (notice.isNotEmpty()) Notice(notice, marks().danger)
            if (connecting) ProgressLine("正在连接…")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Linen.Space.m.dp)) {
                TextAction("连接并启用", {
                    if (connecting) return@TextAction
                    val current = candidate()
                    connecting = true
                    notice = ""
                    scope.launch {
                        try {
                            val tools = RemoteMcp.discover(current)
                            check(tools.isNotEmpty()) { "这个服务没有可启用的只读工具。" }
                            save(current.copy(enabled = true, tools = tools))
                        } catch (error: CancellationException) { throw error }
                        catch (error: Exception) { notice = (error as? IllegalStateException)?.message ?: "MCP 连接未完成，请重试。" }
                        finally { connecting = false }
                    }
                }, enabled = valid && !connecting)
                TextAction("保存", { save(candidate()) }, enabled = valid && !connecting, muted = true)
                if (existing) TextAction("移除", { confirming = true }, enabled = !connecting, muted = true)
            }
        }
    }
    if (confirming) ConfirmDialog("移除 MCP 服务？", "将移除「${original.name}」及其工具。", "确认移除", "取消",
        onCancel = { confirming = false }, destructive = true) {
        confirming = false
        remove()
    }
}
