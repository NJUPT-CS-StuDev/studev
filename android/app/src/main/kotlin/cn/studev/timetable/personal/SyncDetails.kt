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

@Composable internal fun SyncDetails(sync: Sync, progress: Progress, term: String, local: LocalPlan, login: () -> Unit, ask: (Decision) -> Unit) {
    if (local.owner.isEmpty() || local.owner != progress.owner) {
        Plain(Words.guest, 14.sp, Ink.muted)
        TextAction(Words.login, login)
        return
    }
    val on = progress.enabled
    ToggleRow(Words.toggle, on) { sync.toggle(local.owner, it) }
    if (!on) {
        Plain(Words.scope + Words.files, 14.sp, Ink.muted)
        return
    }
    Plain(progress.label, 16.sp, weight = FontWeight.SemiBold)
    progress.activity?.let { change ->
        val what = change.actions.joinToString("，") { Words.labels.getValue(it) }
        Plain(Words.latest + " · " + importedAt(change.at), 13.sp, Ink.muted)
        Plain(change.client?.let { Words.labels.getValue(it) + " · " + what } ?: what, 14.sp)
    }
    if (progress.status == "error") {
        ErrorNotice(Words.failed, Words.retry, sync::retry)
    }
    fun label(id: String) = if (id.endsWith("-1")) "第一学期" else "第二学期"
    progress.conflict?.let { dispute ->
        val remote = dispute.remote
        Plain(label(dispute.term) + " · " + Words.mismatch, 14.sp)
        Compare(Words.thisDevice, dispute.local.plan, remote.conflicts)
        Compare(Words.other, remote.plan ?: Plan(), remote.conflicts)
        for (mine in listOf(true, false)) {
            val choice = if (mine) Words.mine else Words.theirs
            TextAction(choice, { ask(Decision(label(dispute.term) + " · " + choice + "？", Words.resolveBody) { sync.resolve(dispute, mine) }) },
                enabled = progress.status == "conflict")
        }
    }
    var expanded by remember(local.owner) { mutableStateOf(false) }
    Disclosure(Words.options, expanded, Modifier.topHairline(Ink.line)) { expanded = it }
    if (expanded) {
        Plain(Words.scope + Words.files, 14.sp, Ink.muted)
        Plain(Words.stopped, 14.sp, Ink.muted)
        if ((local.revision ?: 0) > 0 && !local.plan.empty && progress.status == "ok") {
            val name = label(term)
            TextAction(Words.clearCloud.replace("{term}", name), {
                ask(Decision(Words.clearTitle.replace("{term}", name), Words.clearBody) { sync.clearTerm(term, local) })
            })
        }
    }
}

@Composable private fun Compare(title: String, plan: Plan, fields: Set<String>) {
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Plain(title, 16.sp, weight = FontWeight.SemiBold)
        for (field in fields) {
            Plain(when (field) { "last" -> "提前结课"; "exams" -> "考试安排"; "labs" -> "实验安排"; else -> "个人课表" }, 14.sp)
            val items = if (field == "last") plan.last.values.map { it.name + " · " + it.date + " 第 " + it.period + " 节" }
                else if (field == "labs") plan.labs?.rows.orEmpty().map { listOf(it.date, it.start, it.course.name, it.project, it.location).joinToString(" · ") }
                else labels(plan, field == "exams")
            for (value in items.ifEmpty { listOf(Words.empty) }) Plain(value, 13.sp, Ink.muted)
            if (field == "exams") plan.exams?.skip?.takeIf { it.isNotEmpty() }?.let { Plain("不参加 " + it.size + " 场", 13.sp) }
        }
    }
}
