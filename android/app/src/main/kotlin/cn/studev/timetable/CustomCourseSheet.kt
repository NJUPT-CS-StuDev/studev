package cn.studev.timetable

import dev.linen.ui.MultiChoice
import dev.linen.ui.ActionButton
import dev.linen.ui.ChoiceOption
import dev.linen.ui.Field
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.ImeAction
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.TextAction
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.world.*

/**
 * Courses of one's own, as web/campus/timetable/CustomCourses.tsx: what the teaching office's timetable does not have
 * (an elective it misses, a practical that takes a week), added by hand alongside the published timetable.
 */
@Composable fun CustomCourseSheet(weeks: Int, periods: Int, model: CampusModel, course: CustomCourse? = null, saved: (() -> Unit)? = null, onClose: () -> Unit) {
    var name by remember(course?.id) { mutableStateOf(course?.name.orEmpty()) }
    var days by remember(course?.id) { mutableStateOf(course?.days ?: listOf(1)) }
    var from by remember(course?.id) { mutableIntStateOf(course?.periods?.firstOrNull() ?: 1) }
    var to by remember(course?.id) { mutableIntStateOf(course?.periods?.lastOrNull() ?: minOf(2, periods)) }
    var weekText by remember(course?.id) { mutableStateOf(course?.weeks?.joinToString(",") ?: "1-$weeks") }
    var room by remember(course?.id) { mutableStateOf(course?.room.orEmpty()) }
    var teacher by remember(course?.id) { mutableStateOf(course?.teacher.orEmpty()) }
    val parsed = Courses.parseWeeks(weekText, weeks)
    val ready = name.isNotBlank() && days.isNotEmpty() && parsed != null && from <= to
    fun add() {
        if (!ready) return
        model.saveCustomCourse(CustomCourse(course?.id ?: java.util.UUID.randomUUID().toString(), name.trim(), days.sorted(), listOf(from, to), parsed!!, room.trim().ifEmpty { null }, teacher.trim().ifEmpty { null }))
        (saved ?: onClose)()
    }
    PlainSheet(if (course == null) "添加自定义课程" else "编辑课程", onClose, back = onClose, backLabel = "返回") {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Plain("记录课表里没有的课程或实习，按所选的教学周和节次显示。", 13.sp, Ink.muted, modifier = Modifier.padding(bottom = 12.dp))
            Field(name, "课程名称", { name = it.take(60) }, Modifier.padding(bottom = 8.dp), hint = "如金工实习")
            MultiChoice((1..7).map { it to WEEKDAYS[it] }, { it in days }) { day -> days = if (day in days) days - day else days + day }
            PickerGrid(Modifier.padding(vertical = 8.dp)) { cell ->
                FormPicker("开始节次", from, (1..periods).map { ChoiceOption(it, "第 $it 节") }, cell) { from = it; if (to < it) to = it }
                FormPicker("结束节次", to, (from..periods).map { ChoiceOption(it, "第 $it 节") }, cell) { to = it }
            }
            Field(weekText, "教学周", { weekText = it.take(120) }, Modifier.padding(bottom = 8.dp), hint = "1-$weeks",
                help = "可填 1-16、单1-15 或 3,5,7", problem = if (parsed == null) "请填写有效周次，例如 1-$weeks。" else null)
            Field(room, "地点", { room = it.take(60) }, Modifier.padding(bottom = 8.dp), hint = "选填，如工程训练中心")
            Field(teacher, "教师", { teacher = it.take(40) }, Modifier.padding(bottom = 12.dp), hint = "选填",
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }))
            FlowRow(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(16.dp, androidx.compose.ui.Alignment.End), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TextAction("取消", onClose, muted = true)
                ActionButton(if (course == null) "添加课程" else "保存修改", go = true, enabled = ready) { add() }
            }
        }
    }
}
