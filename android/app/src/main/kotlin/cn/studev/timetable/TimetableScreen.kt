package cn.studev.timetable

import cn.studev.design.LayersCopy
import cn.studev.design.ScheduleCopy
import dev.linen.ui.PageControls
import dev.linen.ui.ToolAction
import dev.linen.ui.TrackSpan
import dev.linen.ui.ChoiceOption
import dev.linen.ui.ErrorNotice
import dev.linen.ui.ProgressLine
import dev.linen.ui.ActionButton
import dev.linen.ui.Disclosure
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Linen
import dev.linen.ui.Plain
import dev.linen.ui.SmallTag
import dev.linen.ui.TextAction
import dev.linen.ui.topHairline
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import dev.linen.ui.LineIcon
import dev.linen.ui.Chevron
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.app.AcademicState
import cn.studev.app.CampusModel
import cn.studev.data.*
import cn.studev.me.PersonalSettings
import cn.studev.app.marks
import cn.studev.timetable.personal.ExamNotice
import cn.studev.timetable.personal.PersonalSheet
import cn.studev.world.*
import java.time.LocalDate

/** Whoever is being looked at, unfolded along time. */
@Composable fun TimetableScreen(route: Route, model: CampusModel, state: AcademicState, settings: PersonalSettings, ready: Boolean, now: Moment, walk: suspend (String) -> cn.studev.navigation.WalkEstimate?, onAccount: () -> Unit, onEvent: (LineEvent, CampusLine) -> Unit) {
    val views = rememberSaveableStateHolder()
    val term = state.term
    val year = state.calendar.filter { it.schedule != null }
    val active = year.semesterOn(now.date)
    val selected = year.semesterOn(route.day ?: now.date)
    if (term == null || !ready || (selected != null && selected.schedule?.teaching != term.term)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().padding(24.dp),
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            val failure = state.error
            if (failure == null) ProgressLine("正在读取课表…") else {
                ErrorNotice(failure, "重试", model::load)
                if (route.day != null) TextAction("回到今天", { route.day = now.date })
            }
        }
        return
    }
    val terms = year.map { entry -> ChoiceOption(entry.start, termName(entry.number), detail = "本学期".takeIf { entry == active }) }
    fun choose(start: String) {
        val target = year.first { it.start == start }
        if (target != selected) {
            route.selectTerm(target.landOn(now.date, active))
        }
    }
    val isMe = route.whoType == "me"
    var managing by remember(term.term, isMe) { mutableStateOf<String?>(null) }
    managing?.let { PersonalSheet(state, model, route, onAccount, start = it) { managing = null } }
    var reference by remember(term.term, route.scale, state.selected.local, settings.klass, isMe) { mutableStateOf(false) }
    var others by remember(route.whoType, route.whoId, state.repository) { mutableStateOf<CampusLine?>(null) }
    LaunchedEffect(route.whoType, route.whoId, state.repository) {
        others = null
        if (isMe) return@LaunchedEffect
        val repo = state.repository ?: return@LaunchedEffect
        val meetings = when (route.whoType) {
            "class" -> runCatching { repo.schedule(route.whoId) }.getOrDefault(emptyList())
            "teacher" -> model.meetings().filter { row -> row.teachers.any { it.name == route.whoId } }
            "course" -> model.meetings().filter { Names.course(it.course.name) == route.whoId }
            "room" -> model.meetings().filter { it.room == route.whoId }
            else -> emptyList()
        }
        val exams = if (route.whoType == "course") runCatching { repo.allExams().filter { Names.course(it.course.name) == route.whoId } }.getOrDefault(emptyList()) else if (route.whoType == "class") runCatching { repo.exams(route.whoId) }.getOrDefault(emptyList()) else emptyList()
        val labs = when (route.whoType) {
            "class" -> runCatching { repo.labs(route.whoId) }.getOrDefault(emptyList())
            "teacher" -> runCatching { repo.allLabs().filter { route.whoId in it.teachers } }.getOrDefault(emptyList())
            "course" -> runCatching { repo.allLabs().filter { Names.course(it.course.name) == route.whoId } }.getOrDefault(emptyList())
            "room" -> runCatching { repo.allLabs().filter { it.room == route.whoId } }.getOrDefault(emptyList())
            else -> emptyList()
        }
        others = CampusLine(term, state.periods, meetings, labs, exams, state.holidays, null, guide = repo.guide)
    }
    val tasks by model.tasks.all.collectAsStateWithLifecycle()
    val line = remember(isMe, reference, others, state, settings, tasks) { when {
        !isMe -> others
        reference && state.selected.reference.isNotEmpty() -> CampusLine(term, state.periods, emptyList(), emptyList(),
            state.selected.reference, state.holidays, null, reference = true, guide = state.repository?.guide ?: return@remember null)
        else -> model.myLine(state, settings, cn.studev.me.TaskStore.live(tasks))
    } }
    if (line == null) { Box(Modifier.fillMaxSize()); return }
    var previewRows by remember(route.preview, state.repository) { mutableStateOf(emptyList<TeachingMeeting>()) }
    LaunchedEffect(route.preview, state.repository) { previewRows = route.preview?.let { id -> model.meetings().filter { it.teaching_class.id == id } }.orEmpty() }
    val scale = route.scale
    // A week opened as "now" shows what is left of this one, or the next one once this is over.
    val display = remember(line, isMe, settings.hiddenLayers) { if (isMe) line.visible(settings.hiddenLayers) else line }
    val day = route.day ?: if (scale == "week") display.weekShown(now) else now.date
    val hidden = isMe && settings.hiddenLayers.containsAll(CampusLine.LAYER_ORDER)
    var choosingLayers by remember { mutableStateOf(false) }
    if (choosingLayers) LayerSheet(settings, model) { choosingLayers = false }
    val monday = day.minusDays((day.dayOfWeek.value - 1).toLong())
    val week = line.weekOf(day)
    val ahead = if (route.day == null) CampusLine.daysBetween(now.date.minusDays(now.date.dayOfWeek.value - 1L), monday) / 7 else 0
    val classId = if (isMe) settings.klass else if (route.whoType == "class") route.whoId else null
    val recordState = examRecordOf(state, classId, scale == "exam")
    val record = recordState.record
    val title = when {
        !isMe -> if (route.whoType == "teacher") "${route.whoId} 老师" else if (route.whoType == "room") Names.room(route.whoId) else route.whoId
        scale == "list" -> ScheduleCopy.todo
        scale == "exam" -> "考试"
        scale == "term" -> "${term.year}–${term.year + 1} 学年"
        scale == "week" -> if (week != null) "第 $week 周" else "假期"
        else -> "${dateLabel(day)} ${WEEKDAYS[day.dayOfWeek.value]}"
    }
    val lastDay = if (scale == "term") remember(line) { line.lastLesson() } else null
    val pending = line.tasks.count { it.parent == null && it.done == null && it.deleted != true }
    val duration = selected?.weeks ?: term.weeks.size
    val sub = when (scale) {
        "list" -> if (pending > 0) "$pending 项待办" else "暂无待办"
        // Two lines, so the narrow header never breaks inside a date.
        "exam" -> when {
            isMe -> "${term.year}–${term.year + 1} 学年" + if (terms.size > 1) "" else " · ${termName(term.number)}"
            state.repository?.examTerm == null -> ScheduleCopy.examUnpublished
            else -> "公开考表 · 显示 ${Exams.agenda(line.exams, now).upcoming.size} 场"
        }
        "term" -> (line.weekOf(now.date)?.takeIf { it <= duration }?.let { "第 $it / $duration 周" } ?: "$duration 周") + (lastDay?.let { " · 课上到 ${dateLabel(it)}" } ?: "")
        "week" -> (if (ahead == 1) "下周 · " else if (ahead > 1) "$ahead 周后 · " else "") + "${dateLabel(monday)} – ${dateLabel(monday.plusDays(6))}"
        else -> if (week != null) "第 $week 周" else "假期"
    }
    val order = listOf("day", "week", "term")
    var pinch by remember { mutableFloatStateOf(1f) }
    val unconfigured = isMe && settings.klass == null && !state.selected.plan.imported &&
        state.selected.uncut.isEmpty() && route.preview == null && state.missing.isEmpty()
    Column(Modifier.fillMaxSize().pointerInput(scale) {
        detectTransformGestures { _, _, zoom, _ ->
            pinch *= zoom
            val step = if (pinch < .72f) 1 else if (pinch > 1.38f) -1 else 0
            if (step != 0) {
                if (scale in order) order.getOrNull(order.indexOf(scale) + step)?.let { route.scale = it; route.termMode = "course" }
                pinch = 1f
            }
        }
    }.statusBarsPadding().padding(horizontal = 16.dp)) {
        PageControls {
            TimetableHeader(title, sub, scale, isMe, selected?.start.orEmpty(), terms, ::choose,
                onMyTimetable = { route.myTimetable() }, onSchedule = { managing = "schedule" },
                onSelect = { route.scale = it; route.termMode = "course" },
                onShift = { route.day = day.plusDays(it) }, onToday = { route.day = now.date; route.preview = null })
            if (isMe && scale != "list") state.missing.unread(state.selected.plan)?.let { message ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Plain(message, 14.sp, Ink.muted, modifier = Modifier.weight(1f))
                    TextAction(ScheduleCopy.retry, model::load)
                }
            }
        }
        val empty = hidden && (scale == "day" || scale == "week") && previewRows.isEmpty()
        if (empty) {
            Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Plain(LayersCopy.hidden, 16.sp)
                TextAction(LayersCopy.choose, { choosingLayers = true })
            }
        }
        if (!empty) Column(Modifier.weight(1f)) {
            Box(Modifier.weight(1f)) {
                views.SaveableStateProvider("${term.term}:${route.whoType}:${route.whoId}:$scale") {
                    when (scale) {
                        "list" -> TaskList(line, now, model.tasks, model.settings) { onEvent(it, line) }
                        "week" -> WeekView(display, line, day, now, record, previewRows, settings.layers, unconfigured,
                            onDay = { route.day = it; route.scale = "day" },
                            onLayers = if (isMe) ({ choosingLayers = true }) else null) { onEvent(it, line) }
                        "term", "exam" -> TermView(line, display, state, model, now, isMe, recordState, state.classes.firstOrNull { it.id == classId }?.practice.orEmpty(), settings, route, scale == "exam",
                            { choosingLayers = true }, { reference = !reference }, { managing = it }, { route.day = it; route.scale = "week" }) { onEvent(it, line) }
                        else -> DayView(display, line, day, now, isMe, record, route, walk, settings.layers, model.tasks) { onEvent(it, line) }
                    }
                }
            }
            if (route.preview != null && previewRows.isNotEmpty()) PreviewDock(previewRows, line, week, settings.timetableEdits(term.term).added.contains(route.preview), Modifier.align(Alignment.CenterHorizontally),
                onCancel = { route.preview = null },
                onAdd = { model.addTeachingClass(previewRows); route.preview = null })
        }
    }
}

/** How a class's exams came to be: loaded once per class, for every view and sheet that shows an exam. */
data class ExamRecordState(val record: ExamRecord?, val failed: Boolean, val retry: () -> Unit)
@Composable fun examRecordOf(state: AcademicState, classId: String?, includePublic: Boolean = false): ExamRecordState = key(classId, state.repository) {
    var attempt by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    val record by produceState<ExamRecord?>(null, classId != null || includePublic, attempt) {
        value = null; failed = false
        try { if (classId != null || includePublic) value = state.repository?.examRecord(classId) }
        catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
    }
    ExamRecordState(record, failed) { attempt++ }
}

private fun goneSummary(events: List<LineEvent>): String {
    val counts = LinkedHashMap<String, Int>()
    for (event in events) counts[event.short] = (counts[event.short] ?: 0) + 1
    return counts.entries.joinToString("、") { (name, count) -> if (count > 1) "$name（$count 节）" else name }
}

@Composable internal fun DayView(line: CampusLine, attending: CampusLine, day: LocalDate, now: Moment, isMe: Boolean, record: ExamRecord?, route: Route, walk: suspend (String) -> cn.studev.navigation.WalkEstimate?, order: List<String>, store: cn.studev.me.TaskStore, onOpen: (LineEvent) -> Unit) {
    val today = day == now.date
    val events = remember(line, day) { line.on(day) }
    val tones = remember(attending) { CourseTones.of(attending) }
    val monday = day.minusDays((day.dayOfWeek.value - 1).toLong())
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (isMe && today) NextBlock(line, now, route, walk)
        BoxWithConstraints(Modifier.fillMaxWidth().padding(bottom = 14.dp)) {
            // Leave room for two digits in each of seven equal columns. All cells reserve the exam marker.
            val daySize = with(LocalDensity.current) { minOf(15.sp.toDp(), maxWidth / 7 / 1.25f).toSp() }
            Row(Modifier.fillMaxWidth()) {
                (0L until 7L).forEach { offset ->
                    val date = monday.plusDays(offset)
                    val hasExam = line.exams.any { it.date == date.toString() }
                    val on = date == day
                    Column(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp))
                        .background(if (on) Ink.sunken else Color.Transparent)
                        .clickable { route.day = if (date == now.date) null else date }.padding(vertical = 2.dp),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Plain(WEEKDAYS[date.dayOfWeek.value].drop(1), 11.5.sp, Ink.faint)
                        Plain(date.dayOfMonth.toString(), daySize, if (date == now.date) Ink.brand else Ink.text, if (date == now.date) FontWeight.SemiBold else FontWeight.Medium)
                        Spacer(Modifier.size(4.dp).background(if (hasExam) marks().exam else Color.Transparent, RoundedCornerShape(2.dp)))
                    }
                }
            }
        }
        // What is due by the end of the day, with no time of its own, is listed above the day's hours.
        val due = line.dueOn(day)
        if (due.isNotEmpty()) {
            Plain((if (day == now.date) "今天" else dateLabel(day)) + "截止", 13.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(bottom = 4.dp))
            val labels = remember(line) { TaskLabels(line) }
            due.forEach { task ->
                TaskRow(task, labels = labels, now = now, deadlineRow = true,
                    onCheck = { store.toggleDone(task) }, onOpen = { onOpen(taskEvent(task, day)) })
            }
            Spacer(Modifier.height(10.dp))
        }
        if (events.isEmpty()) { if (due.isEmpty()) Empty(line.holidays[day] ?: "这一天没有安排"); return@Column }
        val fold = today && isMe
        val gone = if (fold) events.filter { it.end <= now.min } else emptyList()
        val live = if (fold) events.filter { it.end > now.min } else events
        if (gone.isNotEmpty()) {
            var expanded by remember(day) { mutableStateOf(false) }
            Disclosure(expanded, onChange = { expanded = it }) { Plain("已结束 ${gone.size} 项 · ${goneSummary(gone)}", 13.sp, Ink.muted, maxLines = 1) }
            if (expanded) gone.forEach { item -> KeyRow(hm(item.start), item.name, chevron = true) { onOpen(item) } }
        }
        if (live.isEmpty()) { Empty("今天的课都上完了"); return@Column }
        // The campus day opens with the first period. Before that nobody looks for a room, and the column does not
        // stretch back to midnight: "now" joins it only within the hour before the day's first thing.
        val opens = clock(line.periods.first().start)
        val awake = fold && now.min >= minOf(opens, live.first().start) - 60
        val free = maxOf(now.min, opens)
        val from = (if (awake) minOf(now.min, live.first().start) else live.first().start) - 14
        val to = maxOf(live.maxOf { it.end } + 24, if (awake) now.min + 20 else 0)
        fun y(minutes: Int): Dp = (minutes - from).dp
        val mark = marks()
        val hairline = Ink.line
        Box(Modifier.fillMaxWidth().height(y(to))) {
            var hour = (from / 60 + 1) * 60
            while (hour <= to) {
                val at = hour
                if (!(awake && kotlin.math.abs(at - now.min) < 16)) DayTime("${at / 60}:00", Ink.faint, Modifier.offset(y = y(at) - 8.dp).width(36.dp))
                Box(Modifier.padding(start = 44.dp).fillMaxWidth().height(1.dp).offset(y = y(at)).background(hairline))
                hour += 60
            }
            val layout = remember(live, order) { DayLayout(live, order) }
            val layers = layout.layers
            val spans = layers.map { TrackSpan(y(it.event.start), y(it.event.end)) }
            val nameHeight = with(LocalDensity.current) { 19.sp.toDp() }
            val lineHeight = with(LocalDensity.current) { 18.sp.toDp() }
            // Free time labels also occupy space in the track.
            val gaps = buildList {
                if (awake && live.first().start - free >= 45) add(free to live.first().start)
                layout.clusters.zipWithNext { run, next ->
                    val start = maxOf(if (today) maxOf(run.end, now.min) else run.end, opens)
                    if (next.start - start >= 30 && next.start - run.end >= 45) add(start to next.start)
                }
            }
            val labels = gaps.map { (start, end) ->
                val top = y((start + end) / 2) - lineHeight / 2
                TrackSpan(top, top + lineHeight)
            }
            val occupied = spans + labels
            gaps.forEachIndexed { i, (start, end) ->
                val leadNow = awake && start == now.min && end == live.first().start
                Plain("${if (leadNow) "现在有空" else "空 ${durationText(end - start)}"} · 看这时的空教室 ›",
                    12.5.sp, Ink.muted, maxLines = 1, lineHeight = 18.sp,
                    modifier = Modifier.padding(start = 54.dp).offset(y = labels[i].start).clickable { route.rooms(day to start) })
            }
            layers.forEachIndexed { index, (event, under, labelStart, labelEnd) ->
                val full = labelStart == event.start && labelEnd == event.end
                val box = if (full) spans[index].label(42.dp, y(to), occupied) else spans[index]
                val size = maxOf(1.dp, box.length - 2.dp)
                val labelHeight = if (full) null else (y(labelEnd) - y(labelStart) - 2.dp).coerceAtLeast(0.dp)
                EventTile(event, CourseTones.toneOf(event, tones, line.courseMeetings), false,
                    Modifier.padding(start = 44.dp, end = (under * 8).dp).fillMaxWidth().offset(y = box.start + 1.dp).height(size),
                    true, event.exam?.let { Exams.wasChanged(record, it) } == true,
                    labelTop = y(labelStart) - spans[index].start, labelHeight = labelHeight, compact = full && size < nameHeight) { onOpen(event) }
            }
            if (awake) {
                Box(Modifier.padding(start = 44.dp).fillMaxWidth().height(1.5.dp).offset(y = y(now.min)).background(mark.now))
                DayTime(hm(now.min), mark.now, Modifier.offset(y = y(now.min) - 8.dp).width(40.dp), weight = FontWeight.SemiBold)
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable private fun NextBlock(line: CampusLine, now: Moment, route: Route, walk: suspend (String) -> cn.studev.navigation.WalkEstimate?) {
    val event = remember(line, now) { line.next(now) } ?: return
    var walking by remember(event.id, event.room) { mutableStateOf<cn.studev.navigation.WalkEstimate?>(null) }
    LaunchedEffect(event.id, event.room, now.min) { if (Names.placed(event.room)) walking = walk(event.room!!) }
    val today = event.date == now.date
    val during = today && event.start <= now.min
    val caption = when {
        during -> "进行中，至 ${hm(event.end)}"
        today -> "下一项 · 还有 ${durationText(event.start - now.min)}"
        CampusLine.daysBetween(now.date, event.date) == 1 -> "下一项 · 明天"
        else -> "下一项 · ${dateLabel(event.date)}"
    }
    val exam = Exams.agenda(line.exams, now).days(now.date).firstOrNull()
    val mark = marks()
    Row(Modifier.fillMaxWidth().padding(bottom = 18.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(Modifier.weight(1f)) {
            Plain(caption, 12.5.sp, Ink.muted)
            Plain("${hm(event.start)} ${event.name}", 19.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(vertical = 2.dp))
            Plain((if (event.room != null) Names.room(event.room) else "课表没写地点") + (walking?.takeIf { !during }?.let { " · 步行${cn.studev.map.Routing.duration(it.seconds)}到${it.arrival}" } ?: ""), 13.5.sp, Ink.muted)
            if (exam != null) Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                SmallTag("考试", mark.exam, mark.onExam)
                val days = exam.second
                Plain("${if (days == 0) "今天" else if (days == 1) "明天" else "$days 天后"} " + exam.third.joinToString("、") { "${Names.course(it.course.name)} ${it.start}" }, 13.sp, maxLines = 1)
            }
        }
        if (Names.placed(event.room)) ActionButton("去这里", go = true) { route.map(nav = event.room) }
    }
    HorizontalDivider(color = Ink.line, modifier = Modifier.padding(bottom = 18.dp))
}

@Composable private fun Empty(text: String) = Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) { Plain(text, 14.sp, Ink.faint) }

/** Colour swatch of the legend, drawn the way its cell is. */
@Composable private fun Swatch(fill: Color, edge: Color?, label: String, letter: String? = null, letterColor: Color = Ink.text, edgeWidth: Dp = 1.dp) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(12.dp).clip(RoundedCornerShape(3.dp)).background(fill).then(if (edge != null) Modifier.border(edgeWidth, edge, RoundedCornerShape(3.dp)) else Modifier), contentAlignment = Alignment.Center) {
            if (letter != null) Plain(letter, 10.sp, letterColor, FontWeight.Bold)
        }
        Plain(label, 12.sp, Ink.muted, modifier = Modifier.padding(start = 5.dp))
    }
}

/** A term calendar or the exam list, reached from their respective timetable tabs. */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable private fun TermView(line: CampusLine, grid: CampusLine, state: AcademicState, model: CampusModel, now: Moment, isMe: Boolean, recordState: ExamRecordState, practice: List<Practice>, settings: PersonalSettings, route: Route, examPage: Boolean,
    onLayers: () -> Unit, onSwitch: () -> Unit, onManage: (String) -> Unit, onPick: (LocalDate) -> Unit, onOpen: (LineEvent) -> Unit) {
    val record = recordState.record
    val mark = marks()
    val hairline = Ink.line
    val calendar = state.calendar.firstOrNull { it.start == line.term.weeks.firstOrNull()?.start }
    val grade = CampusLine.grade(state.classes.find { it.id == settings.klass }?.grade, line.term)
    val plan = if (isMe && !examPage) line.run ?: settings.runPlan(line.term.term, state.rule(settings), grade, preview = true) else null
    val link = if ((grade ?: 0) >= 3) state.notice?.makeup?.source ?: state.notice?.source else state.notice?.source
    val runnable = remember(plan, line) { plan?.let { CampusLine.runDates(it.rule, line.holidays).toSet() + it.days.map(LocalDate::parse) }.orEmpty() }
    val latestVersion = record?.history?.lastOrNull()?.id
    val source = if (state.selected.plan.exams != null && !line.reference) "personal" else "class"
    val scope = settings.klass?.takeIf { isMe }?.let { "${line.term.term}:$source:$it" }
    val visit = settings.examVisits[scope]
    val seen = visit?.opened ?: visit?.baseline
    val agenda = remember(line, now) { Exams.agenda(line.exams, now) }
    val ahead = agenda.days(now.date)
    val taken = agenda.ended
    val hasExams = line.exams.isNotEmpty() || record?.history?.isNotEmpty() == true || recordState.failed
    val ordered = state.calendar
    val mode = if (route.termMode == "run" && plan != null) "run" else "course"
    val run = plan.takeIf { mode == "run" }
    androidx.lifecycle.compose.LifecycleResumeEffect(scope, latestVersion, examPage) {
        if (scope != null && latestVersion != null && (visit == null || (examPage && visit.opened != latestVersion))) {
            model.settings.update { current ->
                val entry = current.examVisits[scope] ?: cn.studev.me.ExamVisit(latestVersion)
                val next = if (examPage) entry.copy(opened = latestVersion) else entry
                current.copy(examVisits = current.examVisits + (scope to next))
            }
        }
        onPauseOrDispose { }
    }
    val fresh = !examPage && Exams.fresh(record, seen)
    val selected = calendar
    val following = selected?.let { ordered.getOrNull(ordered.indexOf(it) + 1) }
    val matrix = remember(line.term, selected, following, examPage) {
        if (examPage) null else termGrid(line.term, selected, following)
    }
    val courses = line.exams.map { it.course.code ?: it.course.name }.distinct().size
    val offGrid = practice.filter { it.weeks.isNotEmpty() }.distinctBy { it.name to it.weeks }.sortedWith(compareBy({ it.weeks.first() }, { it.name }))
    var selectedPractice by remember(line.term.term, practice, examPage) { mutableStateOf<Practice?>(null) }
    val weekNow = line.weekOf(now.date)
    val canEditPractice = isMe && settings.klass != null
    fun practiceKey(item: Practice) = "practice:${settings.klass}:${item.name}|${item.weeks.joinToString(",")}"
    val hiddenPractice = settings.timetableEdits(line.term.term).hidden.toSet()
    val (omitted, shown) = offGrid.partition { canEditPractice && practiceKey(it) in hiddenPractice }
    var showHidden by remember(line.term.term, settings.klass) { mutableStateOf(false) }
    selectedPractice?.let { item ->
        val key = practiceKey(item)
        PracticeSheet(item, line, weekNow, state, route, key in hiddenPractice, if (canEditPractice) ({
            model.settings.updateTimetable(line.term.term) { edits ->
                edits.copy(hidden = if (key in edits.hidden) edits.hidden - key else edits.hidden + key)
            }
        }) else null) { selectedPractice = null }
    }
    var takenOpen by remember { mutableStateOf(false) }
    var skippedOpen by remember { mutableStateOf(false) }
    // What one has taken away stays listed, greyed; exams of courses not on one's timetable can be taken away at once.
    val skipped = if (isMe && !line.reference) model.skippedExams(state).sortedWith(compareBy({ it.date }, { it.start })) else emptyList()
    fun lead(days: Int) = when (days) { 0 -> "今天"; 1 -> "明天"; else -> "$days 天后" }
    fun dayHead(date: LocalDate) = "${dateLabel(date)} ${WEEKDAYS[date.dayOfWeek.value]}"
    fun eventOf(exam: Exam) = line.on(LocalDate.parse(exam.date)).firstOrNull { it.exam?.id == exam.id }
    @Composable fun examRow(exam: Exam, lead: String) =
        AheadRow(lead, exam.warning + Names.course(exam.course.name) + if (Exams.wasChanged(record, exam)) " · 改过" else "", (if (lead == exam.start) "到 ${exam.end}" else "${exam.start}–${exam.end}") + " · ${Exams.place(exam)}") { eventOf(exam)?.let(onOpen) }
    val layers = remember(settings.layers, mode) { CalendarLayers(settings.layers, "run".takeIf { run != null }) }
    val states = remember(matrix, grid, layers, plan, now, selected, following) {
        matrix?.rows.orEmpty().flatMap { it.days }.filterNot { it.part == DayPart.Out }.associate { day ->
            val date = day.date
            val text = date.toString()
            val detail = if (day.part == DayPart.Opening) following else selected
            fun covers(span: DaySpan) = span.start <= text && text <= span.end
            val holiday = detail?.holidays?.firstOrNull(::covers)?.name ?: line.holidays[date]
            val activity = detail?.events?.firstOrNull(::covers)?.name
            val canRun = run != null && date in runnable
            val gone = plan != null && CampusLine.runGone(plan.rule, date, now)
            val stack = layers.stack(grid.on(date), grid.dueOn(date).isNotEmpty(), canRun && text in run?.days.orEmpty())
            val paint = stack.map { if (it == "run") if (gone) "rdone" else "rplan" else it }
            val kind = paint.firstOrNull() ?: when {
                holiday != null -> "hol"
                activity != null -> "event"
                else -> ""
            }
            val season = if (day.part == DayPart.Break) selected?.pause?.name else if (matrix?.opening == date) "开学" else null
            val action = if (!canRun) null else if (text in run?.days.orEmpty()) "点一下去掉" else if (gone) "点一下补记" else "点一下排上"
            val note = (listOfNotNull(dateLabel(date), season, holiday, activity) + stack.mapNotNull { LayersCopy.labels[it] } + listOfNotNull(action)).joinToString(" ")
            val interactive = if (run != null) canRun else day.part == DayPart.Term || stack.isNotEmpty() || (day.part == DayPart.Opening && following?.schedule != null)
            date to DayCell(kind, note, interactive, paint.drop(1), canRun && !gone && "run" !in stack)
        }
    }
    val present = states.values.flatMap { it.marks + it.kind + if (it.available) "ropen" else "" }.toSet() + if (now.date in states) setOf("today") else emptySet()
    // The pages sit above the list, so the list never starts scrolled past them while they appear.
    Column(Modifier.fillMaxSize()) {
    if (plan != null) Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.End) {
        if (mode == "run") ActionButton("完成", go = true) { route.termMode = "course" }
        else ToolAction("排早锻炼", "Footprints") { route.termMode = "run" }
    }
    LazyColumn(Modifier.weight(1f).fillMaxWidth()) {
        if (examPage) {
            item {
                if (isMe) ExamNotice(state, model, record, line.reference, settings.klass, agenda.upcoming, skipped.size, onSwitch) { onManage("exams") }
                else cn.studev.timetable.personal.Announcement(line.guide, line.term.term, false)
            }
            if (ahead.isNotEmpty()) item {
                Column(Modifier.padding(top = 4.dp, bottom = 14.dp)) {
                    val first = ahead.first()
                    Plain("${lead(first.second)}考试", 22.sp, weight = FontWeight.SemiBold)
                    Plain(first.third.joinToString("、") { line.short(it.course.name) }, 14.sp, Ink.muted, modifier = Modifier.padding(top = 2.dp))
                }
            }
            ahead.forEachIndexed { at, (date, _, exams) ->
                item {
                    Row(Modifier.fillMaxWidth().topHairline(hairline).padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        val next = at == 0
                        Column(Modifier.width(52.dp).clip(RoundedCornerShape(10.dp)).background(if (next) mark.exam else Color.Transparent)
                            .then(if (next) Modifier else Modifier.border(1.5.dp, mark.exam, RoundedCornerShape(10.dp))).padding(vertical = 5.dp),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            val ink = if (next) mark.onExam else Ink.text
                            Plain("${date.monthValue}月", 11.sp, ink)
                            Plain("${date.dayOfMonth}", 22.sp, ink, FontWeight.SemiBold)
                            Plain(WEEKDAYS[date.dayOfWeek.value], 11.sp, ink)
                        }
                        Column(Modifier.weight(1f)) {
                            exams.forEachIndexed { index, exam ->
                                Row(Modifier.fillMaxWidth().then(if (index > 0) Modifier.topHairline(hairline) else Modifier).clickable { eventOf(exam)?.let(onOpen) }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Plain(exam.warning + Names.course(exam.course.name), 16.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f, fill = false))
                                            if (Exams.wasChanged(record, exam)) Plain("有调整", 11.5.sp, mark.warning, FontWeight.Medium, modifier = Modifier.padding(start = 8.dp))
                                        }
                                        Plain("${exam.start}–${exam.end} · ${Exams.place(exam)}", 13.sp, Ink.muted, modifier = Modifier.padding(top = 2.dp))
                                    }
                                    Chevron(color = Ink.faint)
                                }
                            }
                        }
                    }
                }
            }
            item { Plain(line.guide.official, 13.sp, Ink.muted, modifier = Modifier.padding(vertical = 12.dp)) }
            if (taken.isNotEmpty()) item {
                Disclosure(takenOpen, Modifier.topHairline(hairline), onChange = { takenOpen = it }) { Plain("${ScheduleCopy.examEnded} ${taken.size} 场", 13.5.sp, Ink.muted) }
                if (takenOpen) taken.forEach { examRow(it, dateLabel(LocalDate.parse(it.date))) }
            }
            // Taken away: out of the way, folded at the bottom, each one a tap from coming back.
            if (skipped.isNotEmpty()) item {
                Disclosure(skippedOpen, Modifier.topHairline(hairline), onChange = { skippedOpen = it }) { Plain("已隐藏 ${skipped.size} 场 · 不提醒", 13.5.sp, Ink.muted) }
                if (skippedOpen) {
                    TextAction("全部恢复", { model.examChoices(skipped.associate { it.id to true }) })
                    skipped.forEach { exam ->
                        Row(Modifier.fillMaxWidth().topHairline(hairline).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Plain(dateLabel(LocalDate.parse(exam.date)), 13.sp, Ink.faint, modifier = Modifier.width(52.dp))
                            Column(Modifier.weight(1f)) {
                                Plain(exam.warning + Names.course(exam.course.name), 15.sp, Ink.faint, maxLines = 1)
                                Plain("${exam.start}–${exam.end} · ${Exams.place(exam)}", 12.5.sp, Ink.faint)
                            }
                            TextAction("恢复", onClick = { model.examAttendance(exam.id, true) })
                        }
                    }
                }
            }
            if (record != null && (if (isMe) settings.klass != null else route.whoType == "class")) item { ExamRecordView(record) }
            if (recordState.failed) item { Column(Modifier.padding(vertical = 24.dp)) { Plain("暂时看不了更新记录", 13.sp, Ink.muted); TextAction("重试", onClick = recordState.retry) } }
            return@LazyColumn
        }
        if (matrix == null) return@LazyColumn
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (isMe) Box(Modifier.size(28.dp).clickable(onClick = onLayers), contentAlignment = Alignment.Center) {
                    LineIcon(Navigation.entries.getValue("layers").icon, Modifier.semantics { contentDescription = LayersCopy.title })
                } else Spacer(Modifier.width(28.dp))
                WEEKDAYS.drop(1).forEach { Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Plain(it.drop(1), 11.5.sp, Ink.faint) } }
            }
        }
        items(matrix.rows.size) { index ->
            val week = matrix.rows[index]
            val current = week.days.any { it.part == DayPart.Term && it.date == now.date }
            Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Plain(week.label, if (week.number < 0) 11.sp else 11.5.sp,
                    if (current) Ink.brand else if (week.number < 0) Ink.muted else Ink.faint,
                    if (current) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.width(28.dp), maxLines = 1)
                week.days.forEach { day ->
                    val date = day.date
                    val cell = states[date]
                    if (cell == null) Spacer(Modifier.weight(1f).height(30.dp))
                    else TermDate(day, cell, date == now.date, Modifier.weight(1f)) {
                        if (run != null) model.setRun { it.copy(days = CampusLine.toggleRun(it.days, date)) }
                        else if (cell.kind == "exam") grid.on(date).singleOrNull { it.kind == "exam" }?.let(onOpen) ?: onPick(date)
                        else onPick(date)
                    }
                }
            }
        }
        item {
            if (matrix.duration > 0) selected?.pause?.let { rest ->
                val opening = matrix.opening?.let { " · ${dateLabel(it)}开学" }.orEmpty()
                Plain("${rest.name} · ${dateLabel(LocalDate.parse(rest.start))} – ${dateLabel(LocalDate.parse(rest.end))} · ${matrix.duration} 天$opening",
                    13.sp, Ink.muted, modifier = Modifier.padding(top = 12.dp))
            }
            FlowRow(Modifier.padding(top = 14.dp, bottom = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if ("exam" in present) Swatch(mark.exam, null, "考试")
                if ("lab" in present) Swatch(layerDot("lab"), null, "实验")
                if ("rdone" in present) Swatch(mark.free, null, "已跑")
                if ("rplan" in present) Swatch(Ink.brand.copy(alpha = .16f), Ink.brand, "已排")
                if ("ropen" in present) Swatch(Color.Transparent, Ink.muted.copy(alpha = .35f), "可排")
                if ("class" in present) Swatch(Ink.sunken, hairline, "课程")
                if ("task" in present) Swatch(layerDot("task"), null, "待办")
                if ("event" in present) Swatch(Color.Transparent, mark.free, "校历活动")
                if ("hol" in present) Swatch(Color.Transparent, null, "不上课", "休", mark.holiday)
                if ("today" in present) Swatch(Color.Transparent, mark.now, "今天", edgeWidth = 2.dp)
            }
        }
        item {
            if (run == null && grid.run != null && plan != null) {
                Column(Modifier.fillMaxWidth().topHairline(hairline).clickable { route.termMode = "run" }.padding(vertical = 12.dp)) {
                    Plain("早锻炼", 16.sp, weight = FontWeight.SemiBold)
                    RunProgress(plan, CampusLine.tally(plan, now))
                }
            }
            if (hasExams) Column(Modifier.fillMaxWidth().topHairline(hairline).clickable { route.scale = "exam" }.padding(vertical = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Plain(if (courses > 0) "考试 · 共 $courses 门" else "考试 · 最新安排与更新记录", 17.sp, weight = FontWeight.SemiBold)
                    if (fresh) Box(Modifier.padding(start = 6.dp).size(6.dp).clip(RoundedCornerShape(3.dp)).background(mark.warning))
                }
                val first = ahead.firstOrNull()
                if (first == null) Plain("查看考试安排", 14.sp, weight = FontWeight.Medium, modifier = Modifier.padding(top = 2.dp))
                else {
                    Plain("${dayHead(first.first)} · ${lead(first.second)}", 14.sp, weight = FontWeight.Medium, modifier = Modifier.padding(top = 2.dp))
                    first.third.forEach { exam ->
                        Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Plain(exam.warning + Names.course(exam.course.name), 13.5.sp, Ink.muted, modifier = Modifier.weight(1f), maxLines = 1)
                            Plain("${exam.start} · ${Exams.place(exam)}", 13.5.sp, Ink.muted)
                        }
                    }
                }
            }
            if (offGrid.isNotEmpty()) {
                Plain("实践课程", 13.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
                shown.forEach { item ->
                    KeyRow(null, Practices.name(item), Practices.progress(item.weeks, weekNow), chevron = true,
                        trailing = { Plain(Exams.weeksText(item.weeks), 12.5.sp, Ink.muted) }, onClick = { selectedPractice = item })
                }
                if (omitted.isNotEmpty()) {
                    Disclosure(showHidden, Modifier.topHairline(hairline), onChange = { showHidden = it }) { Plain("已隐藏 ${omitted.size} 门", 13.5.sp, Ink.muted) }
                    if (showHidden) omitted.forEach { item ->
                        KeyRow(null, Practices.name(item), Exams.weeksText(item.weeks), chevron = true, onClick = { selectedPractice = item })
                    }
                }
            }
            val calendarAhead = (calendar?.holidays.orEmpty() + calendar?.events.orEmpty() + listOfNotNull(calendar?.pause)).filter { it.end >= now.date.toString() }.sortedBy { it.start }
            if (calendarAhead.isNotEmpty()) {
                Plain("校历", 13.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
                calendarAhead.forEach { item ->
                    val start = LocalDate.parse(item.start); val end = LocalDate.parse(item.end)
                    val custom = if (item in calendar?.events.orEmpty()) " · 按惯例全天停课" else ""
                    AheadRow(if (start <= now.date) "进行中" else lead(CampusLine.daysBetween(now.date, start)), item.name, (if (start == end) dayHead(start) else "${dateLabel(start)} – ${dateLabel(end)}") + custom, null)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    if (run != null) Column(Modifier.fillMaxWidth().topHairline(hairline)) { RunPanel(run, line, now, model, state, link) }
    }
}
/** A line across the grid where the term changes phase: teaching ends, the break begins. */
@Composable private fun AheadRow(lead: String, name: String, note: String, onClick: (() -> Unit)?) {
    val base = Modifier.fillMaxWidth().topHairline(Ink.line)
    Row((if (onClick != null) base.clickable(onClick = onClick) else base).padding(vertical = 11.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Plain(lead, 13.sp, Ink.muted, modifier = Modifier.width(56.dp))
        Column { Plain(name, 14.5.sp, weight = FontWeight.Medium); Plain(note, 12.5.sp, Ink.muted) }
    }
}
@Composable private fun PreviewDock(rows: List<TeachingMeeting>, line: CampusLine, week: Int?, added: Boolean, modifier: Modifier, onCancel: () -> Unit, onAdd: () -> Unit) {
    val mine = line.meetings
    fun overlaps(a: TeachingMeeting, b: TeachingMeeting) = a.weekday == b.weekday && a.teaching_class.id != b.teaching_class.id && a.periods.first() <= b.periods.last() && b.periods.first() <= a.periods.last()
    val clashes = rows.flatMap { row -> mine.filter { overlaps(row, it) && it.weeks.any(row.weeks::contains) } }
    val first = clashes.firstOrNull { week != null && week in it.weeks } ?: clashes.firstOrNull()
    val slots = rows.map { "${WEEKDAYS[it.weekday]} ${it.periods.first()}–${it.periods.last()} 节" }.distinct().take(3).joinToString("，")
    Surface(modifier.padding(bottom = 12.dp).fillMaxWidth(), shape = RoundedCornerShape(10.dp), color = Ink.paper, border = BorderStroke(1.dp, Ink.line), shadowElevation = 4.dp) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f)) {
                Plain(Names.course(rows.first().course.name), 13.5.sp, weight = FontWeight.SemiBold, maxLines = 1)
                if (first != null) Plain("与${line.short(first.course.name)}时间冲突", 12.sp, marks().danger, maxLines = 1)
                else Plain("${rows.first().teachers.joinToString(" ") { it.name }} · $slots", 12.sp, Ink.muted, maxLines = 1)
            }
            TextAction("取消", onCancel)
            ActionButton(if (added) "已加入" else "加入课表", go = true, enabled = !added, onClick = onAdd)
        }
    }
}

private fun termName(number: Int) = "第${"一二三"[number - 1]}学期"

private data class DayCell(val kind: String, val note: String, val interactive: Boolean, val marks: List<String>, val available: Boolean)

@Composable private fun layerDot(kind: String): Color = when (kind) {
    "exam" -> marks().exam
    "lab" -> Color(0xffa78bfa)
    "task" -> Color(0xffdb718d)
    "rdone" -> marks().free
    "rplan" -> Ink.brand
    else -> Ink.faint
}

@Composable private fun TermDate(day: TermDay, cell: DayCell, today: Boolean, modifier: Modifier, open: () -> Unit) {
    val mark = marks()
    val shape = RoundedCornerShape(4.dp)
    val fill = when (cell.kind) {
        "exam", "rdone" -> layerDot(cell.kind)
        "class" -> Ink.sunken
        "rplan", "lab", "task" -> layerDot(cell.kind).copy(alpha = .22f)
        else -> if (day.part == DayPart.Break) Ink.brand.copy(alpha = .07f) else Color.Transparent
    }
    val ink = when (cell.kind) {
        "exam" -> mark.onExam
        "rdone" -> Color.White
        "hol" -> mark.holiday
        "event" -> mark.free
        "" -> if (cell.available) Ink.text else if (day.part == DayPart.Break) Ink.muted else Ink.faint
        else -> Ink.text
    }
    val outline = when {
        today -> Modifier.border(2.dp, mark.now, shape)
        cell.kind == "rplan" -> Modifier.border(1.dp, Ink.brand, shape)
        cell.available -> Modifier.border(1.dp, Ink.muted.copy(alpha = .35f), shape)
        cell.kind == "event" -> Modifier.border(1.dp, mark.free.copy(alpha = .5f), shape)
        else -> Modifier
    }
    Box(modifier.height(30.dp).padding(horizontal = 1.5.dp).clip(shape).background(fill).then(outline)
        .semantics { contentDescription = cell.note }.then(if (cell.interactive) Modifier.clickable(onClick = open) else Modifier),
        contentAlignment = Alignment.Center) {
        Plain(dayLabel(day.date), 12.sp, ink, if (cell.kind in listOf("exam", "event", "hol")) FontWeight.SemiBold else FontWeight.Normal)
        Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 2.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            cell.marks.forEach { kind -> Box(Modifier.size(4.dp).background(layerDot(kind), RoundedCornerShape(2.dp))) }
        }
    }
}
