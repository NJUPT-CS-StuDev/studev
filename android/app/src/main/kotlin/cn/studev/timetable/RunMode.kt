package cn.studev.timetable

import dev.linen.ui.ActionButton
import dev.linen.ui.Chip
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PageControls
import dev.linen.ui.ToolAction
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import dev.linen.ui.SegmentedBar
import dev.linen.ui.ProgressSegment
import dev.linen.ui.Field
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import dev.linen.ui.PlainSheet
import dev.linen.ui.TextAction
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.world.*
import java.time.LocalDate

@Composable internal fun RunProgress(plan: RunPlan, tally: RunTally) {
    val left = tally.segments[2] + tally.need
    val mark = marks()
    val colors = listOf(mark.free, mark.exam, Ink.brand.copy(alpha = .52f), Ink.muted.copy(alpha = .24f))
    val labels = listOf("已跑 ${tally.done}", if (plan.adjust < 0) "扣减 ${-plan.adjust}" else "奖励 ${plan.adjust}", "已排 ${tally.planned}", "待排 ${tally.need}")
    FlowRow(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Plain(if (left == 0) "已达目标" else "还要跑 $left 次", 19.sp, weight = FontWeight.SemiBold)
        Plain("目标 ${plan.rule.required} 次", 13.sp, Ink.muted, modifier = Modifier.align(Alignment.CenterVertically))
    }
    SegmentedBar(tally.segments.mapIndexed { i, count -> ProgressSegment(count, colors[i], labels[i]) },
        Modifier.padding(vertical = 12.dp))
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        labels.forEachIndexed { index, label ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.size(9.dp).background(colors[index], RoundedCornerShape(3.dp)))
                Plain(label, 13.sp, Ink.muted)
            }
        }
    }
}

@Composable fun RunPanel(plan: RunPlan, line: CampusLine, now: Moment, model: CampusModel, state: AcademicState, link: String?) {
    var editing by remember(line.term.term) { mutableStateOf(false) }
    var expanded by remember(line.term.term) { mutableStateOf(false) }
    val browser = LocalUriHandler.current
    val rule = plan.rule
    val tally = CampusLine.tally(plan, now)
    val proposed = remember(line, plan, now) { CampusLine.planRuns(plan, line, now) }
    val shortage = CampusLine.tally(plan.copy(days = proposed), now).need
    val controls: @Composable ColumnScope.() -> Unit = {
        RunProgress(plan, tally)
        FlowRow(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Plain("${dateLabel(LocalDate.parse(rule.start))} – ${dateLabel(LocalDate.parse(rule.end))} · ${rule.time.joinToString("–")}", 13.sp, Ink.muted, modifier = Modifier.align(Alignment.CenterVertically))
            if (!link.isNullOrBlank()) TextAction("学校通知 ↗", { runCatching { browser.openUri(link) } })
        }
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("调整计划", modifier = Modifier.weight(1f)) { editing = true }
            ActionButton(if (tally.planned > 0) "重新安排" else "自动安排", go = true, modifier = Modifier.weight(1f),
                enabled = tally.planned > 0 || tally.need > shortage) { model.setRun { it.copy(days = proposed) } }
        }
        if (shortage > 0) Plain(if (tally.planned == 0 && tally.need == shortage) "这段时间已没有可排的日期" else "排满还差 $shortage 次", 13.sp, Ink.muted)
        Spacer(Modifier.height(12.dp))
    }
    PageControls(compact = {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Plain("已排 ${tally.planned}", 13.sp, Ink.muted, modifier = Modifier.weight(1f))
            ToolAction("计划", "Sliders") { expanded = true }
        }
    }, content = controls)
    if (expanded) PlainSheet("早锻炼", { expanded = false }) {
        Column(Modifier.verticalScroll(rememberScrollState()), content = controls)
    }
    if (editing) RunEditor(plan, line, state, model) { editing = false }
}

@Composable private fun RunEditor(plan: RunPlan, line: CampusLine, state: AcademicState, model: CampusModel, close: () -> Unit) {
    val context = LocalContext.current
    val (min, max) = runBounds(line.term, state.calendar)
    var draft by remember { mutableStateOf(plan.rule.window()) }
    var goal by remember { mutableStateOf(draft.required.toString()) }
    var adjustment by remember { mutableIntStateOf(plan.adjust) }
    fun date(value: String, save: (String) -> Unit) {
        val day = LocalDate.parse(value)
        DatePickerDialog(context, { _, y, m, d -> save(LocalDate.of(y, m + 1, d).toString()) }, day.year, day.monthValue - 1, day.dayOfMonth).apply {
            datePicker.minDate = LocalDate.parse(min).atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
            datePicker.maxDate = LocalDate.parse(max).atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.show()
    }
    fun time(index: Int) {
        val value = clock(draft.time[index])
        TimePickerDialog(context, { _, hour, minute ->
            draft = draft.copy(time = draft.time.toMutableList().also { it[index] = hm(hour * 60 + minute) })
        }, value / 60, value % 60, true).show()
    }
    val error = when {
        draft.start < min || draft.end > max -> "请选择学期内的日期"
        draft.start > draft.end -> "结束日期不能早于开始日期"
        draft.time[0] >= draft.time[1] -> "结束时间应晚于开始时间"
        (goal.toIntOrNull() ?: 0) !in 1..366 -> "目标次数应在 1 到 366 之间"
        else -> null
    }
    PlainSheet("早锻炼计划", close) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            KeyRow("开始日期", draft.start, chevron = true, onClick = { date(draft.start) { draft = draft.copy(start = it) } })
            KeyRow("结束日期", draft.end, chevron = true, onClick = { date(draft.end) { draft = draft.copy(end = it) } })
            KeyRow("开始时间", draft.time[0], chevron = true, onClick = { time(0) })
            KeyRow("结束时间", draft.time[1], chevron = true, onClick = { time(1) })
            Field(goal, "目标次数", { goal = it.filter { c -> c in '0'..'9' }.take(3) },
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number))
            KeyRow(null, "奖励与扣减", trailing = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Chip("−", { if (adjustment > -200) adjustment-- })
                    Plain(if (adjustment > 0) "+$adjustment" else adjustment.toString(), 14.sp)
                    Chip("+", { if (adjustment < 200) adjustment++ })
                }
            })
            Plain("已排日期过了结束时间就计入已跑，点日期可取消。", 13.sp, Ink.muted)
            error?.let { Plain(it, 13.sp, marks().danger) }
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                state.notice?.let { notice ->
                    ActionButton("采用学校安排", modifier = Modifier.weight(1f)) { draft = notice.window(); goal = notice.required.toString() }
                }
                ActionButton("保存", go = true, enabled = error == null, modifier = Modifier.weight(1f)) {
                    model.setRun { it.copy(window = draft.copy(required = goal.toInt()), adjust = adjustment) }
                    close()
                }
            }
        }
    }
}

/** A day in the term grid: the 1st of a month says the month, so the term reads as months. */
fun dayLabel(date: LocalDate) = if (date.dayOfMonth == 1) "${date.monthValue}月" else date.dayOfMonth.toString()
