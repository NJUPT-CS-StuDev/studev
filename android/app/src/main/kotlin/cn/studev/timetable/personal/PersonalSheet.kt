package cn.studev.timetable.personal

import cn.studev.design.ImportRowsCopy
import cn.studev.design.ScheduleCopy
import dev.linen.ui.ActionButton
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.TextAction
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
import androidx.compose.ui.text.font.FontWeight
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import cn.studev.app.*
import cn.studev.timetable.CustomCourseSheet
import cn.studev.me.MenuRows
import cn.studev.me.MenuItem
import cn.studev.world.WEEKDAYS

private val time = DateTimeFormatter.ofPattern("M月d日 HH:mm").withZone(ZoneId.of("Asia/Shanghai"))
internal fun importedAt(at: String) = time.format(Instant.parse(at))
private fun ExamPlan.describe() = listOfNotNull(
    at?.let { importedAt(it) + " 导入 " + rows.size + " 场" },
    added.takeIf { it.isNotEmpty() }?.let { "手动添加 " + it.size + " 场" },
).joinToString(" · ")

private fun describe(plan: Plan?) = if (plan == null || plan.empty) "暂无个人日程" else listOfNotNull(
    plan.exams?.let { "考表 " + it.describe() },
    plan.courses?.let { "课表 ${it.rows.size} 行 · ${importedAt(it.at)} 导入" },
    plan.last.size.takeIf { it > 0 }?.let { "$it 门提前结课" }
).joinToString("\n")
private fun labels(plan: Plan, exams: Boolean) = if (exams)
    plan.exams?.seats.orEmpty().map(Seat::label)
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
private data class Preview(val next: Plan, val rows: Projection, val exams: Boolean, val changes: List<ImportChange>)

@Composable fun PersonalSheet(state: AcademicState, model: CampusModel, route: Route, start: String = "schedule", backHome: (() -> Unit)? = null, close: () -> Unit) {
    var page by remember(start) { mutableStateOf(start) }
    val term = state.term?.term ?: return
    val repo = state.repository ?: return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember(term) { PlanStore(context, term) }
    val local = state.selected.local
    val plan = local.plan
    var editing by remember(local) { mutableStateOf<Int?>(null) }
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
            val imported = parse(context.contentResolver, uri, choosingExams, term, plan)
            val rows = repo.stored.project(imported.next)
            val next = if (choosingExams) imported.next else imported.next.copy(
                courses = requireNotNull(imported.next.courses).copy(rows = rows.resolved))
            pending = Preview(next, rows, choosingExams, imported.changes)
        }
    }
    Confirm(confirm) { confirm = null }
    val draft = pending
    val goBack: (() -> Unit)? = when {
        draft != null -> ({ pending = null; error = null })
        page == "manual" && page != start -> ({ page = "exams"; error = null })
        page != start -> ({ page = "schedule"; error = null; remote = null })
        else -> backHome
    }
    val heading = when {
        draft != null -> "核对导入内容"
        page == "manual" -> if (editing != null) ScheduleCopy.editExam else ScheduleCopy.addExam
        page == "exams" -> if (plan.exams != null) "管理个人考表" else "导入个人考表"
        page == "courses" -> if (plan.courses != null) "管理个人课表" else "导入个人课表"
        page == "add" -> ScheduleCopy.addLesson
        page == "last" -> "提前结课"
        page == "sync" -> "日程同步"
        else -> ScheduleCopy.management
    }
    if (page == "custom") {
        CustomCourseSheet(state.term.weeks.size, state.periods.size, model, onClose = close)
        return
    }
    PlainSheet(heading, { (goBack ?: close)() }, back = goBack, backLabel = "返回") {
        key(page, draft) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val current = state.term
            Plain("${current.year}–${current.year + 1} 学年 · 第${"一二三"[current.number - 1]}学期", 13.sp, Ink.muted)
            error?.let { Plain(it, 14.sp, marks().danger) }
            if (busy) Plain("处理中…", 14.sp)
            if (draft != null) {
                val kinds = if (draft.exams) "个人考表" else "个人课表"
                val next = labels(draft.next, draft.exams)
                val old = labels(plan, draft.exams)
                if (draft.exams) {
                    Plain("个人考表 · " + next.size + " 场", weight = FontWeight.SemiBold)
                    val waiting = draft.rows.pending
                    if (draft.rows.matched.isNotEmpty()) Plain(draft.rows.matched.size.toString() + " " + ScheduleCopy.reviewMatched, 14.sp, Ink.muted)
                    if (waiting > 0) Plain(waiting.toString() + " " + ScheduleCopy.reviewPending + "。" + ScheduleCopy.reviewLater, 14.sp)
                    ExamReviews(term, draft.next, draft.rows) { apply ->
                        run {
                            val nextPlan = apply()
                            val nextRows = repo.stored.project(nextPlan)
                            if (pending === draft) pending = draft.copy(next = nextPlan, rows = nextRows)
                        }
                    }
                } else Plain("共 " + draft.rows.meetings.size + " 条上课安排，" + draft.rows.local + " 条仅使用个人记录。其他未排时间的课程不生成日程。")
                if (old.isNotEmpty()) Plain(if (draft.exams) ScheduleCopy.examReplace else ScheduleCopy.courseReplace, 14.sp, Ink.muted)
                draft.changes.forEach { row ->
                    if (old.isNotEmpty()) Plain(ImportRowsCopy.labels.getValue(row.kind) + (if (row.hidden) " · " + ScheduleCopy.stillHidden else ""),
                        13.sp, if (row.recheck || row.kind == "removed") marks().danger else Ink.muted, modifier = Modifier.padding(top = 12.dp))
                    Plain(row.after?.let { next[it] } ?: old[row.before!!], 14.sp)
                    if (row.kind == "changed") Plain(ScheduleCopy.priorTime + " · " + old[row.before!!], 13.sp, Ink.muted)
                    if (row.recheck) Plain(when {
                        row.kind == "manual" -> ScheduleCopy.checkManual
                        row.before?.let { plan.exams?.seats?.getOrNull(it)?.confirmation } != null -> ScheduleCopy.reviewChanged
                        else -> ScheduleCopy.checkChange
                    }, 13.sp, marks().danger)
                }
                ActionButton("确认导入$kinds", go = true, enabled = !busy) { save(draft.next) }
                TextAction("取消", { pending = null; error = null })
            } else when (page) {
                "schedule" -> {
                    val status = if (local.revision == null) "仅本机" else if (local.dirty) "等待同步" else "已开启"
                    MenuRows(Navigation.schedule, mapOf(
                        "exams" to MenuItem(plan.exams?.describe() ?: ScheduleCopy.examHint,
                            if (plan.exams != null) "管理" else "导入") { page = "exams" },
                        "courses" to MenuItem(plan.courses?.let { "${importedAt(it.at)} 导入" } ?: ScheduleCopy.courseHint,
                            if (plan.courses != null) "管理" else "导入") { page = "courses" },
                        "add" to MenuItem { page = "add" },
                        "last" to MenuItem(detail = if (plan.last.isEmpty()) "未设置" else "${plan.last.size} 门") { page = "last" },
                        "sync" to MenuItem(detail = status) { page = "sync" }
                    ))
                    Plain("原文件只在本机读取。" + if (local.revision == null) "清除应用数据会丢失仅保存在本机的日程。" else "", 13.sp, Ink.muted)
                }
                "add" -> MenuRows(Navigation.add, mapOf(
                    "catalog" to MenuItem { close(); route.search(scope = "academic", source = "courses", focus = true) },
                    "custom" to MenuItem { page = "custom" }
                ))
                "manual" -> {
                    val row = editing?.let { plan.exams?.added?.getOrNull(it) }
                    fun change(seat: Seat?) = run {
                        store.save(local, manual(term, plan, editing, seat))
                        done()
                    }
                    ManualExam(row?.effective(), busy, {
                        if (row != null) confirm = Decision(ScheduleCopy.removeExam + "？", row.label()) { change(null) }
                    }) { change(it) }
                }
                "exams", "courses" -> {
                    val exams = page == "exams"
                    val kind = if (exams) "个人考表" else "个人课表"
                    val at = if (exams) plan.exams?.at else plan.courses?.at
                    if (exams) {
                        plan.exams?.added?.forEachIndexed { i, original ->
                            val row = original.effective()
                            KeyRow(ScheduleCopy.examManual, row.name, row.date + " " + row.start + "–" + row.end + " " + row.location,
                                chevron = true, onClick = { editing = i; page = "manual" })
                        }
                        TextAction(ScheduleCopy.addExam, { editing = null; page = "manual" })
                    }
                    if (at != null) Plain("上次导入于 ${importedAt(at)}", 14.sp)
                    val steps = if (exams) listOf(ScheduleCopy.examStart, ScheduleCopy.exams, ScheduleCopy.examFile)
                        else listOf(ScheduleCopy.courseStart, ScheduleCopy.courses, ScheduleCopy.courseFile)
                    Registrar()
                    steps.forEachIndexed { i, step ->
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Plain("${i+1}", 15.sp, Ink.brand)
                            Plain(step, 15.sp, lineHeight = 24.sp)
                        }
                    }
                    Plain(ScheduleCopy.local, 13.sp, Ink.muted)
                    ActionButton((if (at == null) "选择" else "重新导入") + kind, go = true, enabled = !busy) {
                        choosingExams = exams
                        open.launch(if (exams) arrayOf(
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                            "text/plain", "application/x-dbf", "application/dbf", "application/octet-stream"
                        ) else arrayOf("application/pdf"))
                    }
                    if (at != null) TextAction("清除$kind", {
                        confirm = Decision("清除$kind？", "手动添加的安排和原文件都会保留。") {
                            save(if (exams) forgetExams(plan) else plan.copy(courses = null))
                        }
                    })
                }
                "last" -> {
                    Plain(ScheduleCopy.last, 14.sp, Ink.muted)
                    for ((id, end) in plan.last) KeyRow(null, end.name, "${end.date} 第 ${end.period} 节止 · 撤销结课") {
                        save(plan.copy(last = plan.last - id))
                    }
                }
                "sync" -> {
                    Plain(ScheduleCopy.privacy, 14.sp, Ink.muted)
                    Plain("本机 · " + describe(plan), 14.sp)
                    if (local.owner.isEmpty()) Plain(ScheduleCopy.guest, 14.sp, Ink.muted)
                    if (local.owner.isNotEmpty()) {
                        TextAction(if (local.revision == null) "比较本机和云端日程" else "查看云端日程", { run { remote = store.exchange(local) } })
                        if (local.revision != null) TextAction("停止同步", { run { store.stop(local); done() } })
                        remote?.let { copy ->
                            Plain("云端 · " + describe(copy.plan), 14.sp)
                            if (local.revision == null && plan.empty && copy.plan == null) TextAction("开启本学期同步", {
                                run { store.adopt(local, copy); done() }
                            })
                            if (!plan.empty) TextAction("以本机为准并同步", {
                                confirm = Decision("使用本机日程？", "覆盖云端当前学期的日程，并开启同步。") { run { store.upload(local, copy.revision); done() } }
                            })
                            if (copy.plan != null) {
                                TextAction("以云端为准并同步", {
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
    }
}
