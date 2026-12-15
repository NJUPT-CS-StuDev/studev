package top.hicancan.studev.timetable.personal

import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.TextAction
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.hicancan.studev.app.*

@Composable internal fun Registrar() {
    val uri = LocalUriHandler.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        TextAction(ScheduleCopy.registrar + " ↗", { uri.openUri(ScheduleCopy.registrarUrl) })
        TextAction(ScheduleCopy.portal + " ↗", { uri.openUri(ScheduleCopy.portalUrl) })
    }
}

@Composable internal fun Announcement(term: String, individual: Boolean) {
    val updated = term == ScheduleCopy.noticeTerm
    val prefs = LocalContext.current.getSharedPreferences("notices", 0)
    var closed by remember(term) { mutableStateOf(prefs.getBoolean("exams-$term", false)) }
    var more by rememberSaveable(term) { mutableStateOf(false) }
    val uri = LocalUriHandler.current
    val full = !closed && updated && !individual
    Column(Modifier.fillMaxWidth().background(if (individual) Ink.sunken else marks().exam.copy(alpha = .1f),
        RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (full) {
            Plain(ScheduleCopy.noticeTitle, 15.sp, weight = FontWeight.SemiBold)
            Plain(ScheduleCopy.notice + ScheduleCopy.temporary, 14.sp, lineHeight = 22.sp)
        }
        if (individual) Plain(ScheduleCopy.personal, 14.sp)
        else {
            Plain(ScheduleCopy.reference, 14.sp, weight = FontWeight.Medium)
            Plain(ScheduleCopy.check, 14.sp, lineHeight = 22.sp)
        }
        Registrar()
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextAction(if (updated) "具体改了什么？怎么核对？" else "怎样核对个人考试？", { more = true }, Modifier.weight(1f, fill = false))
            if (updated && !individual) TextAction(if (full) "收起" else "展开公告", {
                closed = !closed
                prefs.edit().putBoolean("exams-$term", closed).apply()
            }, muted = true)
        }
    }
    if (more) PlainSheet("怎样核对自己的考试？", { more = false }) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (updated) {
                Plain(ScheduleCopy.noticeTitle, weight = FontWeight.SemiBold)
                Plain(ScheduleCopy.notice)
                Plain(ScheduleCopy.change)
                Plain(ScheduleCopy.school, 14.sp, Ink.muted)
                Plain(ScheduleCopy.college, 14.sp, Ink.muted)
                Plain("班级参考从哪里来？", weight = FontWeight.SemiBold)
                Plain(ScheduleCopy.why)
            }
            Plain("到教务系统逐场核对", weight = FontWeight.SemiBold)
            Plain(ScheduleCopy.path)
            Registrar()
            Plain(ScheduleCopy.official, 14.sp, Ink.muted)
            if (updated) TextAction("查看 12 月 14 日教务处通知 ↗", { uri.openUri(ScheduleCopy.noticeUrl) })
        }
    }
}

@Composable fun ExamReviews(rows: Projection) {
    rows.exams.forEach { exam ->
        val review = exam.review ?: return@forEach
        val reason = when (review.reason) {
            "different" -> ScheduleCopy.different
            "unlisted" -> ScheduleCopy.unlisted
            "ambiguous" -> ScheduleCopy.ambiguous
            else -> ScheduleCopy.unavailable
        }
        Plain("待核对 · $reason", 14.sp, marks().danger)
        Plain("个人记录 · ${exam.label()}", 14.sp)
        review.options.forEach { Plain("公开安排 · $it", 14.sp) }
        Plain(ScheduleCopy.verify, 13.5.sp, Ink.muted)
    }
}

@Composable fun ExamNotice(state: AcademicState, model: CampusModel, showClass: Boolean, klass: String?, count: Int, hidden: Int, onSwitch: () -> Unit, onManage: () -> Unit) {
    val selection = state.selected
    val plan = selection.plan
    val imported = plan.exams
    val rows = selection.rows
    val extra = selection.reference.filterNot { it.id in rows.matched }
    var expanded by remember(plan) { mutableStateOf(false) }
    var decision by remember(plan) { mutableStateOf<Decision?>(null) }
    Confirm(decision) { decision = null }
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        val mine = imported != null && !showClass
        Plain(if (mine) "我的考试 · $count 场待考" else "班级参考 · 显示 $count 场", 18.sp, weight = FontWeight.SemiBold)
        val source = if (mine) "${importedAt(imported.at)} 导入" else klass ?: "尚未选择班级"
        Plain(source + (if (hidden > 0) " · 另有 $hidden 场已隐藏" else "") +
            (if (showClass) " · 个人提醒不变" else ""), 13.sp, Ink.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            if (imported != null && selection.reference.isNotEmpty()) TextAction(if (showClass) "回到我的考试" else "查看班级参考", onSwitch)
            TextAction(if (imported == null) "导入个人考表" else "管理个人考表", onManage)
        }
        ExamReviews(rows)
        Announcement(state.term?.term ?: return@Column, mine)
        if (imported != null && extra.isNotEmpty()) {
            TextAction(if (expanded) "收起班级其他考试" else "班级考表里还有 ${extra.size} 场", { expanded = !expanded })
            if (expanded) extra.forEach { exam ->
                val row = exam.seat()
                KeyRow(null, exam.label(), trailing = {
                    if (row != null && rows.exams.any { it.course.code == row.code }) Plain(ScheduleCopy.sameCourse, 12.sp, Ink.muted)
                    else if (row != null) TextAction("加入", {
                        decision = Decision("已在教务系统确认参加？", exam.label()) {
                            model.savePersonal(plan.copy(exams = imported.copy(added = imported.added + row)))
                        }
                    })
                })
            }
        }
    }
}
