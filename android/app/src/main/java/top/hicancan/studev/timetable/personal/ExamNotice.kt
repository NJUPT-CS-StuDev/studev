package top.hicancan.studev.timetable.personal

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import top.hicancan.studev.app.*

@Composable private fun Announcement(term: String) {
    if (term != ScheduleCopy.noticeTerm) return
    val prefs = LocalContext.current.getSharedPreferences("notices", 0)
    var closed by remember { mutableStateOf(prefs.getBoolean("exams-$term", false)) }
    if (closed) return
    val uri = LocalUriHandler.current
    Plain(ScheduleCopy.noticeTitle, weight = FontWeight.SemiBold)
    Plain(ScheduleCopy.notice, 14.sp, Ink.muted)
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        TextAction("查看学校通知 ↗", { uri.openUri(ScheduleCopy.noticeUrl) })
        TextAction("我知道了", { prefs.edit().putBoolean("exams-$term", true).apply(); closed = true }, muted = true)
    }
}

@Composable fun ExamReviews(rows: Projection) {
    rows.checked?.let { Plain("公开考表最近核对于 ${importedAt(it)}", 13.sp, Ink.muted) }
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

@Composable fun ExamNotice(state: AcademicState, model: CampusModel, showClass: Boolean, onSwitch: () -> Unit, onManage: () -> Unit) {
    val selection = state.selected
    val plan = selection.plan
    val imported = plan.exams
    val rows = selection.rows
    val extra = selection.reference.filterNot { it.id in rows.matched }
    var expanded by remember(plan) { mutableStateOf(false) }
    var decision by remember(plan) { mutableStateOf<Decision?>(null) }
    Confirm(decision) { decision = null }
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Announcement(state.term?.term ?: return@Column)
        Plain(if (imported != null && !showClass) "我的考试" else "班级参考", weight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            if (imported != null && selection.reference.isNotEmpty()) TextAction(if (showClass) "查看我的考试" else "查看班级参考", onSwitch)
            TextAction(if (imported == null) "导入个人考表" else "管理个人考表", onManage)
        }
        Plain(if (imported == null) ScheduleCopy.reference
            else "个人考表于 ${importedAt(imported.at)} 导入，${rows.matched.size} 场与公开表吻合。切换视图不改变提醒。", 13.5.sp, Ink.muted)
        Plain(ScheduleCopy.official, 13.5.sp, Ink.muted)
        ExamReviews(rows)
        if (imported != null && extra.isNotEmpty()) {
            TextAction(if (expanded) "收起班级其他考试" else "班级另有 ${extra.size} 场未列入个人考表", { expanded = !expanded })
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
