package cn.studev.timetable.personal

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import cn.studev.design.ScheduleCopy
import cn.studev.timetable.Field
import dev.linen.ui.*
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

@Composable internal fun ManualExam(before: Seat?, busy: Boolean, remove: () -> Unit, save: (Seat) -> Unit) {
    val context = LocalContext.current
    var name by remember(before) { mutableStateOf(before?.name.orEmpty()) }
    var campus by remember(before) { mutableStateOf(before?.campus.orEmpty()) }
    var room by remember(before) { mutableStateOf(before?.location.orEmpty()) }
    var code by remember(before) { mutableStateOf(before?.code.orEmpty()) }
    var date by remember(before) { mutableStateOf(before?.date) }
    var start by remember(before) { mutableStateOf(before?.start) }
    var end by remember(before) { mutableStateOf(before?.end) }
    fun pickTime(value: String?, initial: String, onPick: (String) -> Unit) {
        val t = LocalTime.parse(value ?: initial)
        TimePickerDialog(context, { _, hour, minute -> onPick(LocalTime.of(hour, minute).toString()) }, t.hour, t.minute, true).show()
    }
    Plain(ScheduleCopy.examName, 14.sp, Ink.muted)
    Field(name, ScheduleCopy.examName, Modifier.semantics { contentDescription = ScheduleCopy.examName }) { name = it.take(120) }
    KeyRow(ScheduleCopy.examDate, date ?: "选择日期", chevron = true, onClick = {
        val d = date?.let(LocalDate::parse) ?: LocalDate.now(ZoneId.of("Asia/Shanghai"))
        DatePickerDialog(context, { _, y, m, day -> date = LocalDate.of(y, m + 1, day).toString() }, d.year, d.monthValue - 1, d.dayOfMonth).show()
    })
    KeyRow(ScheduleCopy.examStartTime, start ?: "选择时间", chevron = true,
        onClick = { pickTime(start, "08:00") { start = it } })
    KeyRow(ScheduleCopy.examEndTime, end ?: "选择时间", chevron = true,
        onClick = { pickTime(end, start?.let { LocalTime.parse(it).plusHours(2).toString() } ?: "10:00") { end = it } })
    @Composable fun optional(label: String, value: String, limit: Int, apply: (String) -> Unit) {
        Plain(label, 14.sp, Ink.muted)
        Field(value, ScheduleCopy.examOptional, Modifier.semantics { contentDescription = label }) { apply(it.take(limit)) }
    }
    optional(ScheduleCopy.examCampus, campus, 40) { campus = it }
    optional(ScheduleCopy.examRoom, room, 120) { room = it }
    optional(ScheduleCopy.examCode, code, 40) { code = it }
    ActionButton(ScheduleCopy.examSave, go = true, enabled = !busy && name.isNotBlank() && date != null && start != null && end != null) {
        save(Seat(code, name, campus, room, date.orEmpty(), start.orEmpty(), end.orEmpty()))
    }
    if (before != null) TextAction(ScheduleCopy.removeExam, remove, enabled = !busy)
}
