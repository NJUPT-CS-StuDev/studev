package cn.studev.timetable

import dev.linen.ui.MultiChoice
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.ToggleRow
import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.device.TimetableCalendar
import cn.studev.me.PersonalSettings
import cn.studev.world.Exams

/** The timetable in the phone's calendar: four calendars kept up to date as the data and plans change. */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun CalendarSheet(state: AcademicState, settings: PersonalSettings, model: CampusModel, onClose: () -> Unit) {
    val context = LocalContext.current
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    val access = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (result.values.all { it }) pending?.invoke() else model.tell("需要日历权限才能写入手机日历")
        pending = null
    }
    fun set(change: (PersonalSettings) -> PersonalSettings) {
        val action = { model.updatePhone(change) }
        if (TimetableCalendar.permitted(context)) action()
        else { pending = action; access.launch(arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)) }
    }
    PlainSheet("写入手机日历", onClose, back = onClose, backLabel = "返回") {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Plain("每类是手机日历里单独的一个日历，可以分别设颜色和隐藏；课表和数据变了会跟着更新。", 13.sp, Ink.muted, modifier = Modifier.padding(bottom = 8.dp))
            ToggleRow("StuDev 课程", settings.calendar, note = "上课前 15 分钟提醒；不上课的日子写明原因") { on -> set { it.copy(calendar = on) } }
            ToggleRow("StuDev 考试", settings.calendarExams, note = "按下面选的时间提醒") { on -> set { it.copy(calendarExams = on) } }
            ToggleRow("StuDev 待办", settings.calendarTasks, note = "执行安排占用时间，截止时间只作标记") { on -> set { it.copy(calendarTasks = on) } }
            if (state.rule(settings) != null) ToggleRow("StuDev 早锻炼", settings.calendarRun, note = "你排上的那些天，提前 30 分钟提醒") { on -> set { it.copy(calendarRun = on) } }
            Plain("考试提醒", 13.sp, Ink.muted, FontWeight.SemiBold, modifier = Modifier.padding(top = 16.dp, bottom = 8.dp))
            MultiChoice(Exams.REMINDERS, { it in settings.examReminders }) { key ->
                set { current -> current.copy(examReminders = Exams.REMINDERS.map { it.first }.filter { (it == key) != (it in current.examReminders) }) }
            }
            Plain(if (settings.examReminders.isEmpty()) "不提醒" else "可以多选，一个都不选就不提醒", 12.sp, Ink.muted, modifier = Modifier.padding(top = 8.dp))
        }
    }
}
