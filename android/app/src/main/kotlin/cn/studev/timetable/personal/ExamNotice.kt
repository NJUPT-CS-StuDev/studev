package cn.studev.timetable.personal

import cn.studev.data.Exam
import cn.studev.data.ExamRecord
import cn.studev.design.ScheduleCopy
import cn.studev.world.Exams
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*

@Composable internal fun Registrar() {
    val uri = LocalUriHandler.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        TextAction(ScheduleCopy.registrar + " ↗", { uri.openUri(ScheduleCopy.registrarUrl) })
        TextAction(ScheduleCopy.portal + " ↗", { uri.openUri(ScheduleCopy.portalUrl) })
    }
}

@Composable internal fun Announcement(term: String, individual: Boolean, record: ExamRecord?) {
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
        FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            TextAction(ScheduleCopy.registrar + " ↗", { uri.openUri(ScheduleCopy.registrarUrl) })
            val sources = record?.sources.orEmpty()
            val day = sources.mapNotNull { it.published?.take(10) }.maxOrNull()
            if (day != null) {
                val notices = sources.filter { it.published?.startsWith(day) == true }.map { it.notice }.distinct()
                notices.forEachIndexed { i, url ->
                    val number = if (notices.size > 1) " ${i+1}" else ""
                    TextAction(Exams.time(day) + ScheduleCopy.publicNotice + number + " ↗", { uri.openUri(url) })
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextAction(if (updated) ScheduleCopy.changesGuide else ScheduleCopy.checkGuide, { more = true }, Modifier.weight(1f, fill = false))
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
        }
    }
}

@Composable fun ExamNotice(state: AcademicState, model: CampusModel, record: ExamRecord?, showClass: Boolean, klass: String?, upcoming: List<Exam>, hidden: Int, onSwitch: () -> Unit, onManage: (String) -> Unit) {
    val selection = state.selected
    val plan = selection.plan
    val imported = plan.exams
    val rows = selection.rows
    val extra = selection.reference.filterNot { it.id in rows.matched }
    var expanded by remember(plan) { mutableStateOf(false) }
    var decision by remember(plan) { mutableStateOf<Decision?>(null) }
    val scope = rememberCoroutineScope()
    fun add(row: Seat) {
        val term = state.term?.term ?: return
        decision = Decision(ScheduleCopy.relatedConfirm, row.label()) {
            scope.launch {
                try { model.savePersonal(manual(term, plan, seat = row), selection.local) }
                catch (e: CancellationException) { throw e }
                catch (e: IllegalStateException) { model.tell(e.message ?: "未能保存，请重试。") }
            }
        }
    }
    Confirm(decision) { decision = null }
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        val mine = imported != null && !showClass
        val mixed = mine && imported.at == null && rows.retained.isNotEmpty()
        val prompt = when {
            mine || selection.reference.isNotEmpty() -> null
            state.repository?.examTerm == null -> ScheduleCopy.examNoPublic
            klass == null -> ScheduleCopy.examStartLocal
            record == null -> ScheduleCopy.examCheckClass
            else -> ScheduleCopy.examNoReference
        }
        val count = upcoming.size
        val manual = if (mixed) upcoming.count { e -> rows.exams.any { it.id == e.id } } else 0
        val title = when {
            mixed -> ScheduleCopy.examMixed
            mine || prompt != null -> ScheduleCopy.examMine
            else -> ScheduleCopy.examClass
        }
        val status = when {
            prompt != null || mixed -> ""
            count > 0 -> " · $count 场待考"
            hidden > 0 -> ""
            else -> " · ${ScheduleCopy.examNoneAhead}"
        }
        Plain(title + status, 18.sp, weight = FontWeight.SemiBold)
        val source = when {
            prompt != null -> prompt
            !mine -> klass.orEmpty()
            imported.at != null -> importedAt(imported.at) + " 导入"
            mixed && count == 0 -> ScheduleCopy.examNoneAhead
            mixed -> "${ScheduleCopy.examManual} $manual 场 · ${ScheduleCopy.examClass} ${count - manual} 场"
            else -> ScheduleCopy.examManual
        }
        Plain(source + (if (hidden > 0) " · 另有 $hidden 场已隐藏" else "") +
            (if (showClass) " · 个人提醒不变" else ""), 13.sp, Ink.muted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            if (!showClass) TextAction(ScheduleCopy.addExam, { onManage("manual") })
            if (imported != null && selection.reference.isNotEmpty()) TextAction(if (showClass) "回到我的考试" else "查看班级参考", onSwitch)
            TextAction(if (imported == null) "导入个人考表" else "管理个人考表", { onManage("exams") })
        }
        if (mine) state.term?.let { term ->
            ExamReviews(term.term, plan, rows) { apply ->
                scope.launch {
                    try { model.savePersonal(apply(), selection.local) }
                    catch (e: CancellationException) { throw e }
                    catch (e: IllegalStateException) { model.tell(e.message ?: "核对未保存，请重试。") }
                }
            }
        }
        Announcement(state.term?.term ?: return@Column, mine && imported.at != null, record)
        if (!showClass) RelatedExams(state, ::add)
        if (imported?.at != null && extra.isNotEmpty()) {
            TextAction(if (expanded) "收起班级其他考试" else "班级考表里还有 ${extra.size} 场", { expanded = !expanded })
            if (expanded) extra.forEach { exam ->
                val row = exam.seat()
                KeyRow(null, exam.label(), trailing = {
                    if (row != null && rows.exams.any { it.course.code == row.code }) Plain(ScheduleCopy.sameCourse, 12.sp, Ink.muted)
                    else if (row != null) TextAction("加入", { add(row) })
                })
            }
        }
    }
}
