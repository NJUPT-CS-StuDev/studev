package cn.studev.timetable.personal

import cn.studev.data.CampusGuide
import cn.studev.data.Exam
import cn.studev.data.ExamRecord
import cn.studev.design.ScheduleCopy
import dev.linen.ui.Disclosure
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.TextAction
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.edit
import cn.studev.app.*

@Composable internal fun Registrar(guide: CampusGuide) {
    val uri = LocalUriHandler.current
    TextAction(guide.registrar.label + " ↗", { uri.openUri(guide.registrar.url) })
}

@Composable internal fun Announcement(guide: CampusGuide, term: String, individual: Boolean) {
    val uri = LocalUriHandler.current
    val body = if (individual) null else guide.notices[term]
    Column(Modifier.fillMaxWidth().background(if (body == null) Ink.sunken else marks().exam.copy(alpha = .1f),
        RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (body != null) {
            val prefs = LocalContext.current.getSharedPreferences("notices", 0)
            val key = "exams-$term"
            val edition = (listOf(guide.title) + body).joinToString("\n")
            var expanded by remember(key, edition) { mutableStateOf(prefs.all[key] != edition) }
            Disclosure(expanded, onChange = { open ->
                expanded = open
                prefs.edit { putString(key, if (open) null else edition) }
            }) { Plain(guide.title, 15.sp, weight = FontWeight.SemiBold) }
            if (expanded) body.forEach { Plain(it, 14.sp, lineHeight = 22.sp) }
        }
        Plain(if (individual) guide.personal else guide.check, 14.sp, lineHeight = 22.sp)
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            TextAction(guide.bulletin.label + " ↗", { uri.openUri(guide.bulletin.url) })
            Registrar(guide)
        }
    }
}

@Composable fun ExamNotice(state: AcademicState, model: CampusModel, record: ExamRecord?, showClass: Boolean, klass: String?, upcoming: List<Exam>, hidden: Int, onSwitch: () -> Unit, onManage: () -> Unit) {
    val guide = state.repository?.guide ?: return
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
            state.repository.examTerm == null -> ScheduleCopy.examUnpublished + state.repository.help["examNoPublic"]?.let { "。$it" }.orEmpty()
            klass == null -> state.repository.help["examStartLocal"]
            record == null -> ScheduleCopy.examCheckClass
            else -> guide.missing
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
            if (imported != null && selection.reference.isNotEmpty()) TextAction(if (showClass) "回到我的考试" else "查看班级参考", onSwitch)
            TextAction(if (imported == null) "导入个人考表" else "管理个人考表", onManage)
        }
        if (mine) state.term?.let { term ->
            ExamReviews(guide, state.repository.help, term.term, plan, rows) { apply ->
                scope.launch {
                    try { model.savePersonal(apply(), selection.local) }
                    catch (e: CancellationException) { throw e }
                    catch (e: IllegalStateException) { model.tell(e.message ?: "核对未保存，请重试。") }
                }
            }
        }
        Announcement(guide, state.term?.term ?: return@Column, mine && imported.at != null)
        if (!showClass) RelatedExams(state, ::add)
        if (imported?.at != null && extra.isNotEmpty()) {
            Disclosure("班级考表里还有 ${extra.size} 场", expanded) { expanded = it }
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
