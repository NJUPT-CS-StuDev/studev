package cn.studev.timetable.personal

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.design.SyncCopy as Words
import cn.studev.me.Progress
import cn.studev.me.Sync
import dev.linen.ui.*

@Composable internal fun SyncDetails(sync: Sync, progress: Progress, local: LocalPlan, login: () -> Unit, ask: (Decision) -> Unit) {
    if (local.owner.isEmpty() || local.owner != progress.owner) {
        Plain(Words.guest, 14.sp, Ink.muted)
        TextAction(Words.login, login)
        return
    }
    val on = progress.enabled
    KeyRow(null, Words.toggle, trailing = { Toggle(on) { sync.toggle(local.owner, it) } }) {
        sync.toggle(local.owner, !on)
    }
    if (!on) {
        Plain(Words.scope + Words.files, 14.sp, Ink.muted)
        return
    }
    Plain(progress.label, 16.sp, weight = FontWeight.SemiBold)
    progress.activity?.let { change ->
        val what = change.actions.joinToString("，") { Words.labels.getValue(it) }
        Plain(Words.latest + " · " + importedAt(change.at), 13.sp, Ink.muted)
        Plain(Words.labels.getValue(change.client) + " · " + what, 14.sp)
    }
    if (progress.status == "error") {
        Plain(Words.failed, 14.sp, Ink.muted)
        TextAction(Words.retry, sync::retry)
    }
    progress.conflict?.let { remote ->
        Plain(Words.mismatch, 14.sp)
        Compare(Words.thisDevice, local.plan, remote.conflicts)
        Compare(Words.other, remote.plan ?: Plan(), remote.conflicts)
        for (mine in listOf(true, false)) {
            val choice = if (mine) Words.mine else Words.theirs
            TextAction(choice, { ask(Decision(choice + "？", Words.resolveBody) { sync.resolve(mine) }) },
                enabled = progress.status == "conflict")
        }
    }
    var expanded by remember(local.owner) { mutableStateOf(false) }
    Disclosure(Words.options, expanded, Modifier.topHairline(Ink.line)) { expanded = it }
    if (expanded) {
        Plain(Words.scope + Words.files, 14.sp, Ink.muted)
        Plain(Words.stopped, 14.sp, Ink.muted)
        if ((local.revision ?: 0) > 0 && progress.status == "ok")
            TextAction(Words.clearCloud, { ask(Decision(Words.clearTitle, Words.clearBody, sync::clearTerm)) })
    }
}

@Composable private fun Compare(title: String, plan: Plan, fields: Set<String>) {
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Plain(title, 16.sp, weight = FontWeight.SemiBold)
        for (field in fields) {
            Plain(when (field) { "last" -> "提前结课"; "exams" -> "考试安排"; else -> "个人课表" }, 14.sp)
            val items = if (field == "last") plan.last.values.map { it.name + " · " + it.date + " 第 " + it.period + " 节" }
                else labels(plan, field == "exams")
            for (value in items.ifEmpty { listOf(Words.empty) }) Plain(value, 13.sp, Ink.muted)
            if (field == "exams") plan.exams?.skip?.takeIf { it.isNotEmpty() }?.let { Plain("不参加 " + it.size + " 场", 13.sp) }
        }
    }
}
