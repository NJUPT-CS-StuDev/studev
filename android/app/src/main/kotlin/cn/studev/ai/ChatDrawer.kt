package cn.studev.ai

import dev.linen.ui.Chip
import dev.linen.ui.MenuCommand
import dev.linen.ui.CommandMenu
import dev.linen.ui.Field
import dev.linen.ui.ActionButton
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.Disclosure
import dev.linen.ui.TextAction
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*

internal data class CourseProject(val code: String, val name: String)

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun ChatDrawer(
    chats: List<SavedChat>, projects: List<ChatProject>, suggestions: List<CourseProject>, activeChat: String?, activeProject: String?, running: Set<String>,
    openChat: (String) -> Unit, newChat: (String?) -> Unit, openProject: (String) -> Unit,
    saveProject: (ChatProject?, String, String?) -> ChatProject, editInstructions: (ChatProject) -> Unit,
    rename: (SavedChat) -> Unit, updateChat: (SavedChat) -> Unit, remove: (SavedChat) -> Unit, move: (Set<String>) -> Unit, mind: () -> Unit,
) {
    // One list, as on the web: projects on top, each opening in place over its own chats, then the recent chats.
    var open by remember(activeProject) { mutableStateOf(setOfNotNull(activeProject)) }
    var projectsShown by remember { mutableStateOf(true) }
    var marked by remember { mutableStateOf<Set<String>?>(null) }
    var naming by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<ChatProject?>(null) }
    var historyQuery by remember { mutableStateOf("") }
    var archived by remember { mutableStateOf(false) }
    val query = historyQuery.trim()
    val matches = chats.filter { it.archived == archived && Chats.titleOf(it.title, it.thread).contains(query, ignoreCase = true) }
    val recent = matches.filter { archived || it.projectId == null }
    val visibleProjects = projects.filter { project -> project.name.contains(query, ignoreCase = true) || matches.any { it.projectId == project.id } }
    val pinned = recent.filter { it.pinned }.sortedByDescending { it.updated }

    if (naming) {
        var name by remember { mutableStateOf(renaming?.name.orEmpty()) }
        val assigned = projects.mapNotNullTo(mutableSetOf()) { it.course }
        val offered = suggestions.filterNot { it.code in assigned }
        PlainSheet(if (renaming == null) "新建项目" else "重命名项目", { naming = false }) {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Field(name, "项目名称", { name = it.take(60) })
                if (renaming == null && offered.isNotEmpty()) {
                    Plain("从本学期课程开始", 12.sp, Ink.faint)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        offered.forEach { course -> Chip(course.name, { naming = false; openProject(saveProject(null, course.name, course.code).id) }) }
                    }
                }
                ActionButton(if (renaming == null) "创建" else "保存", go = true, enabled = name.isNotBlank()) {
                    val project = saveProject(renaming, name.trim(), null)
                    if (renaming == null) openProject(project.id)
                    naming = false
                }
            }
        }
    }

    @Composable fun ChatRow(chat: SavedChat, indent: Boolean) {
        val selection = marked
        val on = chat.id == activeChat
        val toggle = { if (selection != null) marked = if (chat.id in selection) selection - chat.id else selection + chat.id }
        Row(Modifier.fillMaxWidth().padding(start = if (indent) 18.dp else 0.dp).clip(RoundedCornerShape(10.dp)).background(if (on) Ink.sunken else Color.Transparent)
            .clickable(enabled = selection == null || chat.id !in running) { if (selection == null) openChat(chat.id) else toggle() }.padding(start = 8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (selection != null) Checkbox(chat.id in selection, { toggle() }, enabled = chat.id !in running)
            Plain(Chats.titleOf(chat.title, chat.thread), 14.5.sp, maxLines = 1, modifier = Modifier.weight(1f).padding(vertical = 10.dp))
            if (chat.id in running) Plain("回答中", 11.sp, Ink.brand, modifier = Modifier.padding(start = 5.dp))
            if (selection == null) {
                val blocked = "请等待回答结束".takeIf { chat.id in running }
                CommandMenu("更多", listOf(
                    MenuCommand("重命名") { rename(chat) },
                    MenuCommand(if (chat.pinned) "取消置顶" else "置顶") { updateChat(chat.copy(pinned = !chat.pinned)) },
                    MenuCommand(if (chat.archived) "取消归档" else "归档") { updateChat(chat.copy(archived = !chat.archived)) },
                    MenuCommand(if (chat.projectId == null) "移至项目" else "移至其他项目或移出", disabledReason = blocked) { move(setOf(chat.id)) },
                    MenuCommand("删除", destructive = true, disabledReason = blocked) { remove(chat) },
                ))
            }
        }
    }

    Column(Modifier.fillMaxHeight().statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            if (marked == null) {
                Chip("新对话", { newChat(null) }) {
                    Icon(Icons.Outlined.EditNote, null, Modifier.size(19.dp), tint = Ink.brand)
                }
                CommandMenu("更多对话操作", buildList {
                    add(MenuCommand(if (archived) "返回最近对话" else "查看归档") { archived = !archived })
                    if (!archived && matches.isNotEmpty()) add(MenuCommand("多选对话") { marked = emptySet() })
                })
            } else {
                TextAction("取消", { marked = null })
                val selected = marked.orEmpty()
                TextAction("移动（${selected.size}）", { move(selected); marked = null }, enabled = selected.any { it !in running })
            }
        }
        SearchField(historyQuery, "搜索对话", Modifier.padding(bottom = 7.dp)) { historyQuery = it }
        LazyColumn(Modifier.weight(1f)) {
            if (!archived) item(key = "projects") {
                Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Disclosure("项目", projectsShown, Modifier.weight(1f).padding(horizontal = 8.dp)) { projectsShown = it }
                    TextAction("新建", { renaming = null; naming = true }, muted = true)
                }
            }
            if (projectsShown && !archived) for (project in visibleProjects) {
                val inside = matches.filter { it.projectId == project.id }.sortedWith(compareByDescending<SavedChat> { it.pinned }.thenByDescending { it.updated })
                val expanded = project.id in open || query.isNotEmpty() && inside.isNotEmpty()
                item(key = "project:${project.id}") {
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(if (project.id == activeProject) Ink.sunken else Color.Transparent)
                        .clickable { open = if (expanded) open - project.id else open + project.id }.padding(start = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Icon(if (expanded) Icons.Outlined.FolderOpen else Icons.Outlined.Folder, null, Modifier.size(18.dp), tint = Ink.muted)
                        Plain(project.name, 14.5.sp, maxLines = 1, modifier = Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 10.dp))
                        CommandMenu("项目选项", buildList {
                            add(MenuCommand("在此项目中新建对话") { newChat(project.id) })
                            add(MenuCommand("重命名") { renaming = project; naming = true })
                            if (project.course == null) add(MenuCommand("项目指令") { editInstructions(project) })
                        })
                    }
                }
                if (expanded) {
                    items(inside, key = { "in:${it.id}" }) { chat -> ChatRow(chat, indent = true) }
                    if (inside.isEmpty()) item(key = "empty:${project.id}") { Plain("还没有对话", 13.sp, Ink.faint, modifier = Modifier.padding(start = 26.dp, top = 6.dp, bottom = 6.dp)) }
                }
            }
            if (pinned.isNotEmpty()) {
                item(key = "pinned") { Plain("置顶", 12.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 4.dp)) }
                items(pinned, key = { it.id }) { chat -> ChatRow(chat, indent = false) }
            }
            item(key = "recent") { Plain(if (archived) "已归档" else "最近", 12.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 4.dp)) }
            for ((name, group) in Chats.groups(recent.filterNot { it.pinned }, System.currentTimeMillis())) {
                item(key = "date:$name") { Plain(name, 12.sp, Ink.faint, modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 4.dp)) }
                items(group, key = { it.id }) { chat -> ChatRow(chat, indent = false) }
            }
            if (recent.isEmpty()) item { Plain(if (query.isNotEmpty()) "没有找到对话" else if (archived) "暂无归档对话" else "暂无对话", 13.sp, Ink.faint, modifier = Modifier.padding(10.dp)) }
        }
        HorizontalDivider(color = Ink.line)
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp).clip(RoundedCornerShape(8.dp))
            .clickable(onClick = mind).heightIn(min = 44.dp).padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.BookmarkBorder, null, Modifier.size(17.dp), tint = Ink.muted)
            Plain(if (activeProject == null) "记忆" else "项目记忆", 13.sp, Ink.muted)
        }
    }
}

@Composable internal fun MoveChatsSheet(chats: List<SavedChat>, projects: List<ChatProject>, onClose: () -> Unit, move: (String?) -> Unit) {
    PlainSheet(if (chats.size == 1) "移动对话" else "移动 ${chats.size} 条对话", onClose) {
        val targets = projects.filter { project -> chats.any { it.projectId != project.id } }
        LazyColumn(Modifier.heightIn(max = 380.dp)) {
            if (chats.any { it.projectId != null }) item { KeyRow(null, "普通对话", chevron = true, onClick = { move(null) }) }
            items(targets, key = { it.id }) { project -> KeyRow(null, project.name, chevron = true, onClick = { move(project.id) }) }
            if (targets.isEmpty() && chats.all { it.projectId == null }) item { Plain("先创建一个项目。", 13.sp, Ink.muted) }
        }
    }
}
