package cn.studev.timetable

import cn.studev.design.ScheduleCopy
import cn.studev.design.TaskGroupsCopy
import dev.linen.ui.ActionButton
import dev.linen.ui.Chip
import dev.linen.ui.Disclosure
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Linen
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.ConfirmDialog
import dev.linen.ui.Choice
import dev.linen.ui.ChoiceOption
import dev.linen.ui.SelectionField
import dev.linen.ui.PickerSearch
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import dev.linen.ui.TextAction
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.Manifest
import android.os.Build
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import dev.linen.ui.Field
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.zIndex
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import cn.studev.app.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.IconButton
import androidx.compose.material.icons.automirrored.outlined.Notes
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material3.Icon
import androidx.compose.ui.graphics.compositeOver
import cn.studev.me.TaskStore
import cn.studev.world.*
import java.time.LocalDate

/** A task as something to open: a sheet opens events, and a task is one, whether or not it has a time. */
fun taskEvent(task: Task, today: LocalDate) = LineEvent("task", task.id, task.date?.let(LocalDate::parse) ?: today, task.title, task.title,
    task.start ?: 0, task.end ?: ((task.start ?: 0) + Tasks.MINUTES), null, emptyList(), task = task)

private val PRIORITY_COLORS = listOf(Color.Unspecified, Color(0xFF4F8CFF), Color(0xFFE8A33A))

/** The box a task is ticked in; its edge takes the task's importance. */
@Composable private fun TaskCheck(task: Task, toggle: () -> Unit) {
    val edge = when (task.priority ?: 0) { 0 -> Ink.faint; 3 -> marks().danger; else -> PRIORITY_COLORS[task.priority!!] }
    val done = task.done != null
    val shape = RoundedCornerShape(5.dp)
    Box(Modifier.size(Linen.Size.target.dp).semantics { contentDescription = task.title }
        .toggleable(done, role = Role.Checkbox) { toggle() }, contentAlignment = Alignment.Center) {
        Box(Modifier.size(22.dp).clip(shape).background(if (done) Ink.brand else Color.Transparent)
            .border(1.5.dp, if (done) Ink.brand else edge, shape), contentAlignment = Alignment.Center) {
            if (done) Icon(Icons.Outlined.Check, null, Modifier.size(16.dp), tint = Ink.onBrand)
        }
    }
}

@Composable internal fun <T> MultiChoice(items: List<Pair<T, String>>, on: (T) -> Boolean, onTap: (T) -> Unit) {
    @OptIn(ExperimentalLayoutApi::class)
    FlowRow(Modifier.padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { (value, name) ->
            val active = on(value)
            Box(Modifier.heightIn(min = Linen.Size.target.dp).clip(RoundedCornerShape(Linen.Radius.pill.dp)).background(if (active) Ink.brand else Ink.paper).border(1.dp, if (active) Ink.brand else Ink.line, RoundedCornerShape(Linen.Radius.pill.dp))
                .toggleable(active, role = Role.Checkbox) { onTap(value) }.padding(horizontal = 12.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
                Plain(name, 13.sp, if (active) Ink.onBrand else Ink.text)
            }
        }
    }
}

/** One's own task: everything about it changed in place and kept at once. The same as web/campus/timetable/TaskSheet.tsx. */
@OptIn(ExperimentalLayoutApi::class)
/** The days most often meant, as quickDays in web/campus/timetable/TaskSheet.tsx: today, tomorrow, the day after, this Friday, next Monday. */
private fun quickDays(today: LocalDate): List<Pair<String, LocalDate>> {
    val weekday = today.dayOfWeek.value
    val friday = today.plusDays(((5 - weekday + 7) % 7).toLong())
    return listOfNotNull("今天" to today, "明天" to today.plusDays(1), "后天" to today.plusDays(2), ("周五" to friday).takeIf { friday > today.plusDays(2) }, "下周一" to today.plusDays((8 - weekday).toLong()))
}

/**
 * One's own task, as web/campus/timetable/TaskSheet.tsx: its title edited where it stands; when it is planned, when it
 * is due, how important it is and its course in one row, each opening its own few choices in place; then its steps
 * and a note. Everything is kept as it is changed.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun TaskSheet(task: Task, line: CampusLine, store: TaskStore, settings: cn.studev.me.CampusSettings, top: (@Composable () -> Unit)?, onClose: () -> Unit) {
    val context = LocalContext.current
    var permissionDenied by remember { mutableStateOf(false) }
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { permissionDenied = !it }
    fun ensureNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    var title by remember(task.id) { mutableStateOf(task.title) }
    var note by remember(task.id) { mutableStateOf(task.note.orEmpty()) }
    var step by remember(task.id) { mutableStateOf("") }
    var panel by remember(task.id) { mutableStateOf<String?>(null) }
    var slots by remember(task, line.preferences) { mutableStateOf<List<TimeSlot>?>(null) }
    fun save(change: (Task) -> Task) = store.save(change(task))
    // Steps are read from the store, so a step added here shows at once.
    val all by store.all.collectAsStateWithLifecycle()
    val steps = TaskStore.live(all).filter { it.parent == task.id }
    val courses = line.meetings.associate { Courses.identity(it) to (line.names[Courses.identity(it)] ?: Names.course(it.course.name)) }
    val at = CampusDay.now()
    val now = Moment(at.toLocalDate(), at.hour * 60 + at.minute)
    fun day(value: String): String { val date = LocalDate.parse(value); val days = CampusLine.daysBetween(now.date, date); return when { days == 0 -> "今天"; days == 1 -> "明天"; days == -1 -> "昨天"; days in 2..6 -> WEEKDAYS[date.dayOfWeek.value]; else -> dateLabel(date) } }
    val duration = if (task.start != null && task.end != null) task.end - task.start else 30
    fun planOn(date: LocalDate) = save { it.copy(date = date.toString(), start = it.start ?: 540, end = it.end ?: ((it.start ?: 540) + duration)) }
    fun toggle(list: List<Int>?, minutes: Int) = (if (minutes in list.orEmpty()) list.orEmpty() - minutes else list.orEmpty() + minutes).sorted().ifEmpty { null }
    val late = task.due != null && task.done == null && (task.due.date < now.date.toString() || (task.due.date == now.date.toString() && (task.due.time ?: 1440) <= now.min))
    val brand = Ink.brand
    @Composable fun TagChip(text: String, set: Boolean, key: String, color: Color = Ink.text) {
        val open = panel == key
        Box(Modifier.clip(RoundedCornerShape(16.dp)).border(1.dp, if (open) brand else if (late && key == "due") marks().danger else if (set) Ink.faint else Ink.line, RoundedCornerShape(16.dp))
            .clickable { panel = if (open) null else key }.padding(horizontal = 12.dp, vertical = 6.dp)) {
            Plain(text, 13.5.sp, if (open) brand else if (late && key == "due") marks().danger else if (set) color else Ink.muted)
        }
    }
    @Composable fun Panel(content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).clip(RoundedCornerShape(12.dp)).background(Ink.sunken).padding(12.dp), content = content)
    PlainSheet("", { if (title.isNotBlank() && title.trim() != task.title) save { it.copy(title = title.trim()) }; onClose() }, top) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TaskCheck(task) { store.toggleDone(task) }
                Field(title, ScheduleCopy.todo, { title = it }, Modifier.weight(1f), maxLines = Int.MAX_VALUE,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (title.isNotBlank()) save { it.copy(title = title.trim()) } }))
            }
            FlowRow(Modifier.padding(top = 12.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TagChip(task.date?.let { "${day(it)} ${task.start?.let(::hm).orEmpty()}${task.end?.let { end -> "–${hm(end)}" }.orEmpty()}" } ?: "安排时间", task.date != null, "plan")
                TagChip(task.due?.let { "${day(it.date)}${it.time?.let { time -> " ${hm(time)}" }.orEmpty()} 截止" } ?: "截止", task.due != null, "due")
                TagChip(task.priority?.let { listOf("", "低", "中", "高")[it] + "优先级" } ?: "优先级", task.priority != null, "priority", task.priority?.let { if (it == 3) marks().danger else PRIORITY_COLORS[it] } ?: Ink.text)
                if (courses.isNotEmpty()) TagChip(task.course?.let { courses[it] }?.let(line::short) ?: "课程", task.course != null, "course")
            }
            when (panel) {
                "plan" -> Panel {
                    val days = quickDays(now.date)
                    Choice("安排日期", days.mapIndexed { index, (name, _) -> ChoiceOption(index, name) },
                        days.indexOfFirst { it.second.toString() == task.date }) { planOn(days[it].second) }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Chip(task.date?.let { "${dateLabel(LocalDate.parse(it))} ${WEEKDAYS[LocalDate.parse(it).dayOfWeek.value]}" } ?: "选日期", {
                            val start = task.date?.let(LocalDate::parse) ?: now.date
                            DatePickerDialog(context, { _, y, m, d -> planOn(LocalDate.of(y, m + 1, d)) }, start.year, start.monthValue - 1, start.dayOfMonth).show()
                        })
                        if (task.date != null) Chip("开始 ${hm(task.start!!)}", {
                            TimePickerDialog(context, { _, h, m -> val start = h * 60 + m; save { it.copy(start = start, end = (start + duration).coerceAtMost(1440)) } }, task.start / 60, task.start % 60, true).show()
                        })
                    }
                    if (task.date != null) {
                        Plain("用时", 12.5.sp, Ink.muted, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                        Choice("用时", listOf(ChoiceOption(15, "15 分钟"), ChoiceOption(30, "30 分钟"), ChoiceOption(60, "1 小时"),
                            ChoiceOption(90, "1.5 小时"), ChoiceOption(120, "2 小时")), duration) { minutes -> save { it.copy(end = (it.start!! + minutes).coerceAtMost(1440)) } }
                        Plain("提醒", 12.5.sp, Ink.muted, modifier = Modifier.padding(bottom = 4.dp))
                        MultiChoice(Tasks.TIMED_REMINDERS, { it in task.remind.orEmpty() }) { minutes -> if (minutes !in task.remind.orEmpty()) ensureNotifications(); save { it.copy(remind = toggle(it.remind, minutes)) } }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Chip("找一段空闲", { slots = Planning.available(line, SlotRequest(now.date, now.date.plusDays(6), duration, exclude = task.id, due = task.due), now, 6) })
                        if (task.date != null) Chip("不安排时间", { save { it.copy(date = null, start = null, end = null, remind = null) } })
                    }
                    slots?.let { choices ->
                        if (choices.isEmpty()) Plain("截止前的七天里没有合适的空闲，可以缩短用时。", 13.sp, Ink.muted, modifier = Modifier.padding(top = 8.dp))
                        choices.forEach { slot -> KeyRow(null, "${day(slot.date.toString())} ${hm(slot.start)}–${hm(slot.end)}", if (slot.penalty > 0) "与 ${slot.clashes.size} 项尽量避开的安排重叠" else "这段时间没有别的安排", chevron = true, onClick = { save { it.copy(date = slot.date.toString(), start = slot.start, end = slot.end) }; slots = null }) }
                    }
                }
                "due" -> Panel {
                    // A task for a course is most often due at its next class: one tap sets the deadline to when that class begins.
                    val nextClass = task.course?.let { line.nextLesson(it, now) }
                    val atClass = nextClass != null && task.due?.date == nextClass.date.toString() && task.due.time == nextClass.start
                    val days = quickDays(now.date)
                    val choices = (if (nextClass != null) listOf(ChoiceOption(-1, "下节课前")) else emptyList()) +
                        days.mapIndexed { index, (name, _) -> ChoiceOption(index, name) }
                    val deadline = if (atClass) -1 else days.indexOfFirst { it.second.toString() == task.due?.date }.takeIf { it >= 0 } ?: -2
                    Choice("截止日期", choices, deadline) { index ->
                        if (index < 0) save { it.copy(due = TaskDeadline(nextClass!!.date.toString(), nextClass.start)) }
                        else save { it.copy(due = (it.due ?: TaskDeadline("")).copy(date = days[index].second.toString())) }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Chip(task.due?.date?.let { dateLabel(LocalDate.parse(it)) } ?: "选日期", {
                            val start = task.due?.date?.let(LocalDate::parse) ?: now.date
                            DatePickerDialog(context, { _, y, m, d -> save { it.copy(due = (it.due ?: TaskDeadline("")).copy(date = LocalDate.of(y, m + 1, d).toString())) } }, start.year, start.monthValue - 1, start.dayOfMonth).show()
                        })
                        if (task.due != null) Chip(task.due.time?.let { "时间 ${hm(it)}" } ?: "当天结束前", {
                            val time = task.due.time ?: (18 * 60)
                            TimePickerDialog(context, { _, h, m -> save { it.copy(due = it.due?.copy(time = h * 60 + m, remind = null)) } }, time / 60, time % 60, true).show()
                        })
                    }
                    task.due?.let { due ->
                        Plain("提醒", 12.5.sp, Ink.muted, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                        MultiChoice(if (due.time == null) Tasks.DAY_REMINDERS else Tasks.TIMED_REMINDERS, { it in due.remind.orEmpty() }) { minutes -> if (minutes !in due.remind.orEmpty()) ensureNotifications(); save { it.copy(due = it.due?.copy(remind = toggle(it.due.remind, minutes))) } }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (due.time != null) Chip("改为当天结束前", { save { it.copy(due = it.due?.copy(time = null, remind = null)) } })
                            Chip("不设截止", { save { it.copy(due = null) } })
                        }
                    }
                }
                "priority" -> Panel { Choice("优先级", listOf(ChoiceOption(0, "无"), ChoiceOption(1, "低"), ChoiceOption(2, "中"), ChoiceOption(3, "高")), task.priority ?: 0) { value -> save { it.copy(priority = value.takeIf { it > 0 }) }; panel = null } }
                "course" -> Panel {
                    val options = listOf(ChoiceOption<String?>(null, "不关联课程")) +
                        courses.map { (id, name) -> ChoiceOption<String?>(id, name) }
                    SelectionField("课程", task.course, options, search = PickerSearch("搜索课程", "没有匹配的课程")) { id ->
                        save { it.copy(course = id) }
                        panel = null
                    }
                }
            }
            if (permissionDenied) Plain("通知权限尚未开启，请在系统设置中允许 StuDev 通知。", 13.sp, marks().danger)
            steps.forEach { item ->
                TaskRow(item, onCheck = { store.toggleDone(item) }, onRemove = { store.delete(item.id) })
            }
            Field(step, "添加步骤", { step = it }, Modifier.padding(top = 6.dp), maxLines = Int.MAX_VALUE,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = {
                    if (step.isNotBlank()) {
                        store.save(Task(store.newId(), step.trim(), parent = task.id, modified = ""))
                        step = ""
                    }
                }))
            Field(note, "备注", { note = it; save { current -> current.copy(note = it.trim().ifEmpty { null }) } },
                Modifier.padding(top = 10.dp), minLines = 2, maxLines = 5)
            if (task.date != null && task.start != null) {
                val day = remember(line, task.date) { line.on(LocalDate.parse(task.date)) }
                day.firstOrNull { it.task?.id == task.id }?.let { planned ->
                    EventChoices(planned, line, settings, DayLayout(day, selected = planned).overlaps)
                }
            }
            Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("删除", modifier = Modifier.weight(1f)) { store.delete(task.id); onClose() }
                ActionButton(if (task.done != null) "标为未完成" else "完成", go = true, modifier = Modifier.weight(1f)) { store.toggleDone(task); if (task.done == null) onClose() }
            }
        }
    }
}

/** Display names, colours and visible steps shared by the task list and the day’s deadlines. */
internal class TaskLabels(line: CampusLine) {
    val official = line.meetings.associate { Courses.identity(it) to Names.course(it.course.name) }
    val courses = official.mapValues { (id, name) -> line.short(line.names[id] ?: name) }
    val tones = CourseTones.of(line)
    val steps = line.tasks.filter { it.parent != null && it.deleted != true }.groupBy { it.parent }
}

/** The checkbox and the text have separate hit targets. Let each label wrap before squeezing another. */
@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun TaskRow(
    task: Task, onCheck: () -> Unit, onOpen: (() -> Unit)? = null, onRemove: (() -> Unit)? = null,
    labels: TaskLabels? = null, now: Moment? = null, deadlineRow: Boolean = false,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
        TaskCheck(task, onCheck)
        Box(Modifier.weight(1f)) {
            KeyRow(null, onClick = onOpen) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Linen.Space.s.dp),
                    verticalArrangement = Arrangement.spacedBy(Linen.Space.xs.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    if (task.done == null) Plain(task.title)
                    else androidx.compose.material3.Text(task.title, fontSize = 15.sp, lineHeight = 21.sp,
                        color = Ink.muted, textDecoration = TextDecoration.LineThrough)
                    if (now != null && labels != null) TaskMetadata(task, labels, now, deadlineRow)
                }
            }
        }
        if (onRemove != null) IconButton(onClick = onRemove) {
            Icon(Icons.Outlined.Close, "删除步骤 ${task.title}", Modifier.size(18.dp), tint = Ink.muted)
        }
    }
}

@Composable private fun TaskMetadata(task: Task, labels: TaskLabels, now: Moment, deadlineRow: Boolean) {
    val group = Tasks.group(task, now)
    val ink = when (group) {
        "overdue" -> marks().danger
        "today" -> Ink.brand
        else -> Ink.brand.copy(alpha = .78f).compositeOver(Ink.text)
    }
    val weight = if (group == "today") FontWeight.Medium else FontWeight.Normal
    fun day(value: String) = dayWord(LocalDate.parse(value), now.date)
    task.course?.let { id -> labels.courses[id]?.let { CourseTag(it, labels.tones[id]) } }
    if (!deadlineRow) task.date?.let { date ->
        val range = task.start?.let { hm(it) + (task.end?.let { end -> "–${hm(end)}" } ?: "") }
        Plain(listOfNotNull(day(date), range).joinToString(" "), 12.sp, ink, weight)
    }
    task.due?.let { due ->
        val deadline = if (deadlineRow) due.time?.let(::hm) ?: "当天结束"
            else listOfNotNull(day(due.date), due.time?.let(::hm), "截止").joinToString(" ")
        Plain(deadline, 12.sp, ink, weight)
    }
    val parts = labels.steps[task.id].orEmpty()
    val reminder = !task.remind.isNullOrEmpty() || !task.due?.remind.isNullOrEmpty()
    if (parts.isNotEmpty()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(Icons.Outlined.Checklist, "步骤", Modifier.size(15.dp), tint = Ink.muted)
            Plain("${parts.count { it.done != null }}/${parts.size}", 12.sp, Ink.muted)
        }
    }
    if (!task.note.isNullOrBlank()) Icon(Icons.AutoMirrored.Outlined.Notes, "有备注", Modifier.size(15.dp), tint = Ink.muted)
    if (reminder) Icon(Icons.Outlined.NotificationsNone, "有提醒", Modifier.size(15.dp), tint = Ink.muted)
}

/** Where a row or an empty group sits on the screen while a task is dragged. */
private data class Slot(val group: String, val index: Int, val top: Float, val bottom: Float, val empty: Boolean)

@Composable internal fun TaskSuggestions(
    offers: List<TaskSuggestion>, add: (TaskSuggestion) -> Boolean, setAside: (String) -> Unit,
) {
    if (offers.isEmpty()) return
    var expanded by remember { mutableStateOf(false) }
    var confirmation by remember(offers) { mutableStateOf<TaskSuggestion?>(null) }
    Disclosure(ScheduleCopy.taskIdeas, expanded, Modifier.padding(top = 12.dp)) { expanded = it }
    if (expanded) for (offer in offers) key(offer.key) {
        val source = if (offer.key.startsWith("exam:")) "考试" else "实验"
        KeyRow(null, offer.title, "${dateLabel(LocalDate.parse(offer.eventDate))} $source",
            trailing = {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    TextAction("忽略", { setAside(offer.key) }, muted = true)
                    TextAction(ScheduleCopy.addTaskIdea, { confirmation = offer })
                }
            })
    }
    confirmation?.let { candidate ->
        ConfirmDialog(ScheduleCopy.addTaskIdea, "${candidate.title}\n\n${ScheduleCopy.taskIdeaTiming}",
            "保存", "取消", onCancel = { confirmation = null }) {
            confirmation = null
            if (add(candidate)) setAside(candidate.key)
        }
    }
}

/** Only saved tasks participate in grouping, filtering, counting and dragging. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun TaskList(line: CampusLine, now: Moment, store: TaskStore, settings: cn.studev.me.CampusSettings, onOpen: (LineEvent) -> Unit) {
    var draft by remember { mutableStateOf("") }
    var showDone by remember { mutableStateOf(false) }
    // Groups folded away, as a list keeps them closed while one works on another.
    var folded by remember { mutableStateOf(emptySet<String>()) }
    val labels = remember(line) { TaskLabels(line) }
    var only by remember { mutableStateOf<String?>(null) }
    val official = labels.official
    fun nameOf(task: Task) = task.course?.let { official[it] }
    val allTop = line.tasks.filter { it.parent == null && it.deleted != true }
    val filters = allTop.filter { it.done == null }.mapNotNull(::nameOf).distinct()
    val picked = only?.takeIf { it in filters }
    val top = if (picked == null) allTop else allTop.filter { nameOf(it) == picked }
    val open = top.filter { it.done == null }.sortedWith(Tasks.order)
    val done = top.filter { it.done != null }.sortedByDescending { it.done }
    val quickCourses = remember(line.meetings, line.guide) { line.meetings.distinctBy { Courses.identity(it) }.map { Tasks.QuickCourse(Courses.identity(it), listOf(Names.course(it.course.name), line.short(it.course.name))) } }
    val quick = if (draft.isNotBlank()) Tasks.parse(draft, now, quickCourses) else null
    val hints = settings.state.collectAsState().value.hints
    val setAside = hints.setAside
    val dragTold = hints.dragTold
    val suggested = remember(line, now.date, setAside) { Suggestions.suggest(line, now.date, setAside) }
    fun add() {
        val read = quick ?: return
        // A task just added goes first in its group, where it is seen; with a course picked, it is that course's.
        val course = read.course ?: picked?.let { name -> official.entries.firstOrNull { it.value == name }?.key }
        store.save(Task(store.newId(), read.title, date = read.date, start = read.start, end = read.end, due = read.due, priority = read.priority, course = course, order = -System.currentTimeMillis().toDouble(), modified = ""))
        draft = ""
    }
    fun dayWord(value: String) = dayWord(LocalDate.parse(value), now.date)
    fun grouped(key: String) = open.filter { Tasks.group(it, now) == key }

    // Dragging: the task held, how far it has moved, where it would go, and where everything it could go sits.
    val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
    var dragId by remember { mutableStateOf<String?>(null) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var target by remember { mutableStateOf<Pair<String, Int>?>(null) }
    var dragGroup by remember { mutableStateOf<String?>(null) }
    /** A task goes back into its own group, or into one that gives it a day; the others are not where it can go. */
    fun accepts(group: String) = dragId != null && (group == dragGroup || group in Tasks.DROP_GROUPS)
    val slots = remember { mutableStateMapOf<String, Slot>() }
    val tops = remember { mutableStateMapOf<String, Float>() }
    fun nearest(y: Float): Pair<String, Int>? {
        var best: Pair<String, Int>? = null
        var distance = Float.MAX_VALUE
        for (slot in slots.values.filter { accepts(it.group) }) {
            val edges = if (slot.empty) listOf((slot.top + slot.bottom) / 2 to slot.index) else listOf(slot.top to slot.index, slot.bottom to slot.index + 1)
            for ((edge, at) in edges) { val gap = kotlin.math.abs(y - edge); if (gap < distance) { distance = gap; best = slot.group to at } }
        }
        return best
    }
    var startTop by remember { mutableFloatStateOf(0f) }
    var startY by remember { mutableFloatStateOf(0f) }
    var listBox by remember { mutableStateOf<androidx.compose.ui.layout.LayoutCoordinates?>(null) }
    // The gesture is the list's, not a row's: a row moves when an empty group above it opens to take a drop, and a
    // gesture on something that moves is cancelled. It reads the tasks as they are when it ends.
    val latestOpen by rememberUpdatedState(open)
    val latestNow by rememberUpdatedState(now)
    val hold = Modifier.onGloballyPositioned { listBox = it }.pointerInput(Unit) {
        detectDragGesturesAfterLongPress(
            onDragStart = { at ->
                val y = listBox?.localToRoot(at)?.y ?: return@detectDragGesturesAfterLongPress
                val (key, slot) = slots.entries.firstOrNull { (key, slot) -> key.startsWith("t:") && y >= slot.top && y <= slot.bottom } ?: return@detectDragGesturesAfterLongPress
                haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                startY = y; startTop = slot.top; dragGroup = slot.group; dragOffset = 0f; dragId = key.removePrefix("t:"); slots.remove(key)
            },
            onDrag = { change, amount -> if (dragId != null) { change.consume(); dragOffset += amount.y; target = nearest(startY + dragOffset) } },
            onDragEnd = {
                val goal = target
                val task = latestOpen.firstOrNull { it.id == dragId }
                if (goal != null && task != null) store.saveAll(Tasks.move(task, goal.first, goal.second, latestOpen.filter { Tasks.group(it, latestNow) == goal.first }, latestNow))
                dragId = null; dragGroup = null; target = null; dragOffset = 0f
            },
            onDragCancel = { dragId = null; dragGroup = null; target = null; dragOffset = 0f },
        )
    }
    val brand = Ink.brand

    @Composable fun row(task: Task, group: String?, index: Int) {
        val lifted = task.id == dragId
        val key = "t:${task.id}"
        val dropAbove = group != null && !lifted && target == (group to index)
        val dropBelow = group != null && !lifted && target == (group to index + 1) && grouped(group).filter { it.id != dragId }.lastOrNull()?.id == task.id
        // The row's place in the layout, which the list reads to know what a finger holds and where it can go.
        var modifier = Modifier.fillMaxWidth()
        if (group != null) modifier = modifier.onGloballyPositioned { box ->
            val top = box.positionInRoot().y
            tops[task.id] = top
            if (lifted) slots.remove(key) else slots[key] = Slot(group, index, top, top + box.size.height, false)
        }
        if (lifted) modifier = modifier.zIndex(1f)
        // Where it is drawn follows the finger even when what is above it grows as the drag begins.
        val drawn = if (lifted) Modifier.graphicsLayer { translationY = dragOffset + startTop - (tops[task.id] ?: startTop); shadowElevation = 16f; scaleX = 1.02f; scaleY = 1.02f; shape = RoundedCornerShape(10.dp); clip = true }
            else if (group != null && dragId != null && !accepts(group)) Modifier.graphicsLayer { alpha = .4f } else Modifier
        val paper = Ink.paper
        Box(modifier) { Box(drawn.fillMaxWidth().background(paper).drawBehind {
            if (dropAbove) drawRect(brand, androidx.compose.ui.geometry.Offset(32.dp.toPx(), -1.dp.toPx()), androidx.compose.ui.geometry.Size(size.width - 32.dp.toPx(), 2.dp.toPx()))
            if (dropBelow) drawRect(brand, androidx.compose.ui.geometry.Offset(32.dp.toPx(), size.height - 1.dp.toPx()), androidx.compose.ui.geometry.Size(size.width - 32.dp.toPx(), 2.dp.toPx()))
        }) {
            TaskRow(task, labels = labels, now = now, onCheck = { store.toggleDone(task) },
                onOpen = if (dragId == null) ({ onOpen(taskEvent(task, now.date)) }) else null)
        } }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState(), enabled = dragId == null).then(hold)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Field(draft, ScheduleCopy.addTodo, { draft = it }, Modifier.weight(1f), hint = ScheduleCopy.todoHint, maxLines = 4,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }))
            if (draft.isNotBlank()) Chip("添加", ::add, Modifier.padding(start = 8.dp))
        }
        quick?.let { read ->
            val said = listOfNotNull(
                read.date?.let { "${dayWord(it)} ${read.start?.let(::hm).orEmpty()}${read.end?.let { end -> "–${hm(end)}" }.orEmpty()}" },
                read.due?.let { "${dayWord(it.date)}${it.time?.let { time -> " ${hm(time)}" }.orEmpty()} 截止" },
                read.priority?.let { listOf("", "低优先级", "中优先级", "高优先级")[it] },
                read.course?.let { labels.courses[it] },
            )
            FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (said.isEmpty()) Plain("未指定日期，将放入「${TaskGroupsCopy.someday}」", 12.5.sp, Ink.faint)
                said.forEach { Box(Modifier.clip(RoundedCornerShape(6.dp)).background(brand.copy(alpha = .12f)).padding(horizontal = 8.dp, vertical = 2.dp)) { Plain(it, 12.5.sp, brand) } }
                if (said.isNotEmpty()) Plain(read.title, 12.5.sp, Ink.muted, FontWeight.Medium)
            }
        }
        if (open.size > 1 && !dragTold) Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Plain("按住一件事可以拖动，拖到“今天”“明天”就改了日期", 12.5.sp, Ink.faint, modifier = Modifier.weight(1f))
            Plain("×", 15.sp, Ink.faint, modifier = Modifier.clickable { settings.update { it.copy(hints = it.hints.copy(dragTold = true)) } }.padding(horizontal = 6.dp))
        }
        Spacer(Modifier.height(8.dp))
        if (filters.size > 1) {
            val options = listOf(ChoiceOption<String?>(null, "全部课程")) +
                filters.map { ChoiceOption<String?>(it, line.short(it), it.takeIf { name -> name != line.short(name) }) }
            Choice("筛选课程", options, picked) { only = it }
        }
        Tasks.GROUPS.forEach { (key, name) ->
            val tasks = grouped(key)
            val shown = tasks.filter { it.id != dragId }
            val dropHere = dragId != null && key in Tasks.DROP_GROUPS
            if (tasks.isEmpty() && !dropHere) { slots.remove("e:$key"); return@forEach }
            val shut = key in folded && dragId == null
            Disclosure(!shut, Modifier.padding(top = 6.dp), onChange = { folded = if (it) folded - key else folded + key }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Plain(name, 13.sp, if (key == "overdue") marks().danger else Ink.muted, FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    if (shown.isNotEmpty()) Plain("${shown.size}", 13.sp, Ink.faint)
                }
            }
            if (shut) { tasks.forEach { slots.remove("t:${it.id}") }; slots.remove("e:$key"); return@forEach }
            var at = 0
            // Keyed, so that a row keeps its gesture when an empty group above it opens to take a drop.
            tasks.forEach { task -> val slot = if (task.id == dragId) -1 else at++; key(task.id) { row(task, key, slot) } }
            if (shown.isEmpty() && dropHere) {
                val active = target?.first == key
                Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).heightIn(min = 46.dp).border(1.5.dp, if (active) brand else Ink.line, RoundedCornerShape(10.dp))
                    .onGloballyPositioned { box -> val y = box.positionInRoot().y; slots["e:$key"] = Slot(key, 0, y, y + box.size.height, true) }, contentAlignment = Alignment.Center) {
                    Plain(if (key == "someday") "放到这里，去掉日期" else "放到这里，改到$name", 13.sp, if (active) brand else Ink.faint)
                }
            } else slots.remove("e:$key")
        }
        if (done.isNotEmpty()) {
            Disclosure(showDone, Modifier.padding(top = 8.dp), onChange = { showDone = it }) { Plain("已完成 ${done.size} 项", 13.sp, Ink.muted, FontWeight.SemiBold) }
            if (showDone) done.forEach { key(it.id) { row(it, null, 0) } }
        }
        if (dragId == null && picked == null) TaskSuggestions(suggested,
            add = { store.save(it.toTask(store.newId())) },
            setAside = { key -> settings.update { it.copy(hints = it.hints.copy(setAside = (it.hints.setAside - key + key).takeLast(200))) } })
        Spacer(Modifier.height(24.dp))
    }
}

/** A task's course as a small tag in the course's colour, as .tcourse on the web. */
@Composable private fun CourseTag(name: String, toneIndex: Int?) {
    val mark = toneIndex?.let { tone(it) }
    Box(Modifier.clip(RoundedCornerShape(9.dp)).background(mark?.bg ?: Ink.sunken).padding(horizontal = 7.dp, vertical = 1.dp)) { Plain(name, 11.5.sp, mark?.fg ?: Ink.muted, FontWeight.Medium) }
}
