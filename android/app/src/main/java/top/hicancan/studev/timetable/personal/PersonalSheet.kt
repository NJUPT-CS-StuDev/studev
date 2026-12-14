package top.hicancan.studev.timetable.personal

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import top.hicancan.studev.app.*
import top.hicancan.studev.world.WEEKDAYS

private val time = DateTimeFormatter.ofPattern("M月d日 HH:mm").withZone(ZoneId.of("Asia/Shanghai"))
internal fun importedAt(at: String) = time.format(Instant.parse(at))
private fun describe(plan: Plan?) = if (plan == null || plan.empty) "暂无个人日程" else listOfNotNull(
    plan.exams?.let { "考表 ${it.rows.size} 场 · ${importedAt(it.at)} 导入" },
    plan.courses?.let { "课表 ${it.rows.size} 行 · ${importedAt(it.at)} 导入" },
    plan.last.size.takeIf { it > 0 }?.let { "$it 门提前结课" }
).joinToString("\n")
private fun labels(plan: Plan, exams: Boolean) = if (exams)
    plan.exams?.let { (it.rows + it.added).map(Seat::label) }.orEmpty()
else plan.courses?.rows.orEmpty().map {
    "${it.name} · ${WEEKDAYS[it.weekday]} ${it.periods.joinToString("–")} 节 · ${it.location} · 第 ${it.weeks.joinToString("、")} 周 · ${it.teacher}"
}
data class Decision(val title: String, val text: String, val act: () -> Unit)
@Composable fun Confirm(decision: Decision?, dismiss: () -> Unit) {
    if (decision == null) return
    AlertDialog(onDismissRequest = dismiss, containerColor = Ink.paper,
        title = { Plain(decision.title, 19.sp) },
        text = { Plain(decision.text, 14.sp, Ink.muted, modifier = Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = { TextAction("确认", { dismiss(); decision.act() }) },
        dismissButton = { TextAction("取消", dismiss, muted = true) })
}
private data class Preview(val next: Plan, val rows: Projection, val exams: Boolean)

@Composable fun PersonalSheet(state: AcademicState, model: CampusModel, close: () -> Unit) {
    val term = state.term?.term ?: return
    val repo = state.repository ?: return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember(term) { PlanStore(context, term) }
    val local = state.selected.local
    val plan = local.plan
    var choosingExams by remember { mutableStateOf(false) }
    var pending by remember(local) { mutableStateOf<Preview?>(null) }
    var remote by remember(local) { mutableStateOf<Remote?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Decision?>(null) }
    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true; error = null
        scope.launch {
            try { block() } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = if (e is IllegalStateException || e is IllegalArgumentException) e.message else "处理未完成，请核对文件或网络。原记录已保留。" }
            finally { busy = false }
        }
    }
    fun done() { model.reloadPersonal(); close() }
    fun save(next: Plan) = run { store.save(local, next); done() }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) run {
            val next = parse(context.contentResolver, uri, choosingExams, term, plan)
            pending = Preview(next, repo.project(next), choosingExams)
        }
    }
    Confirm(confirm) { confirm = null }
    val draft = pending
    PlainSheet(if (draft == null) "我的日程" else "核对导入内容", close) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Plain("$term · " + if (local.revision == null) "只保存在本机" else if (local.dirty) "等待同步" else "已开启个人日程同步", 13.sp, Ink.muted)
            error?.let { Plain(it, 14.sp, marks().danger) }
            if (busy) Plain("处理中…", 14.sp)
            if (draft != null) {
                val kinds = if (draft.exams) "个人考表" else "个人课表"
                val next = labels(draft.next, draft.exams)
                val old = labels(plan, draft.exams)
                Plain(if (draft.exams) "共 ${next.size} 场，${draft.rows.matched.size} 场与公开表吻合，${draft.rows.exams.size - draft.rows.matched.size} 场待核对。"
                    else "共 ${draft.rows.meetings.size} 条上课安排，${draft.rows.local} 条仅使用个人记录。其他未排时间的课程不生成日程。")
                if (draft.exams) ExamReviews(draft.rows)
                if (old.isNotEmpty()) Plain("确认后替换原$kinds。" + if (draft.exams) "手动补入和跳过的场次将重置。" else "手动增删与结课标记保留。", 14.sp, marks().danger)
                old.filterNot { it in next }.forEach { Plain("新文件中未找到 · $it", 14.sp, marks().danger) }
                next.forEach { Plain(it, 14.sp) }
                ActionButton("确认导入$kinds", go = true, enabled = !busy) { save(draft.next) }
                TextAction("取消", { pending = null })
            } else {
                Plain(ScheduleCopy.begin, 14.sp)
                Plain(ScheduleCopy.exams, 14.sp, Ink.muted)
                ActionButton("选择个人考表", enabled = !busy) {
                    choosingExams = true
                    open.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"))
                }
                if (plan.exams != null) TextAction("清除个人考表", { confirm = Decision("清除个人考表？", "将恢复班级参考，原文件不受影响。") { save(plan.copy(exams = null)) } })
                Plain(ScheduleCopy.courses, 14.sp, Ink.muted)
                var format by remember { mutableStateOf(false) }
                TextAction("Excel 课表格式", { format = !format })
                if (format) Plain(ScheduleCopy.sheet, 13.sp, Ink.muted)
                ActionButton("选择个人课表", enabled = !busy) { choosingExams = false; open.launch(arrayOf("application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream")) }
                if (plan.courses != null) TextAction("清除个人课表", { confirm = Decision("清除个人课表？", "将恢复班级课程，原文件不受影响。") { save(plan.copy(courses = null)) } })
                for ((id, end) in plan.last) KeyRow(null, end.name, "${end.date} 第 ${end.period} 节止 · 撤销结课") { save(plan.copy(last = plan.last - id)) }
                Plain("本机 · " + describe(plan), 14.sp)
                Plain(ScheduleCopy.privacy, 13.sp, Ink.muted)
                if (local.owner.isNotEmpty()) {
                    TextAction(if (local.revision == null) "查看云端并选择是否同步" else "管理同步", { run { remote = store.exchange(local) } })
                    if (local.revision != null) TextAction("停止同步", { run { store.stop(local); done() } })
                    remote?.let { copy ->
                        Plain("云端 · " + describe(copy.plan), 14.sp)
                        if (local.revision == null && plan.empty && copy.plan == null) TextAction("开启本学期同步", {
                            run { store.adopt(local, copy); done() }
                        })
                        if (!plan.empty) TextAction("使用本机并同步", {
                            confirm = Decision("使用本机日程？", "覆盖云端当前学期的日程，并开启同步。") { run { store.upload(local, copy.revision); done() } }
                        })
                        if (copy.plan != null) {
                            TextAction("使用云端并同步", {
                                confirm = Decision("使用云端日程？", "替换本机当前学期的日程，并开启同步。") { run { store.adopt(local, copy); done() } }
                            })
                            TextAction("清空云端", {
                                confirm = Decision("清空云端并停止同步？", "保留本机记录，其他已同步设备会在下次联网后收到清空操作。") { run { store.clear(local, copy.revision); done() } }
                            })
                        }
                    }
                }
            }
        }
    }
}
