package cn.studev.timetable

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.AccountAction
import cn.studev.app.LocalMeAction
import cn.studev.design.ScheduleCopy
import dev.linen.ui.StepAction
import dev.linen.ui.ToolAction
import dev.linen.ui.TextPicker
import dev.linen.ui.ChoiceOption
import dev.linen.ui.Linen
import dev.linen.ui.Chevron
import dev.linen.ui.Ink
import dev.linen.ui.PageControls
import dev.linen.ui.PageHeader
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.RowWithEnd
import dev.linen.ui.TextAction
import dev.linen.ui.TextTabs

@Composable
internal fun TimetableHeader(
    title: String, subtitle: String, scale: String, mine: Boolean,
    term: String, terms: List<ChoiceOption<String>>, onTerm: (String) -> Unit,
    onMyTimetable: () -> Unit, onSchedule: () -> Unit,
    onSelect: (String) -> Unit, onShift: (Long) -> Unit, onToday: () -> Unit,
    notice: @Composable () -> Unit = {},
) {
    val tabs = listOf("day" to "天", "week" to "周", "term" to "学期", "exam" to "考试") +
        if (mine) listOf("list" to ScheduleCopy.todo) else emptyList()
    var more by remember(scale) { mutableStateOf(false) }
    val scope: (@Composable () -> Unit)? = if (scale == "list" || terms.size < 2) null else ({
        TextPicker("切换学期", term, terms) { more = false; onTerm(it) }
    })
    val actions: @Composable () -> Unit = {
        if (mine) ToolAction(ScheduleCopy.management, "Sliders") { more = false; onSchedule() }
        else ToolAction("我的课表", "CalendarDays") { more = false; onMyTimetable() }
    }
    val navigation: @Composable () -> Unit = {
        BoxWithConstraints {
            TextTabs(tabs, scale, gap = if (maxWidth < Linen.Layout.compact.dp) 0.dp else Linen.Space.m.dp, onSelect = onSelect)
        }
    }
    val toolbar: (@Composable () -> Unit)? = if (scale != "week") null else ({
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepAction("上一周", previous = true) { onShift(-7) }
            TextAction("今天", onToday, muted = true)
            StepAction("下一周", previous = false) { onShift(7) }
        }
    })
    PageControls(compact = {
        Row(Modifier.fillMaxWidth()) {
            RowWithEnd(Modifier.weight(1f), end = toolbar) {
                Row(Modifier.heightIn(min = Linen.Size.target.dp)
                    .clickable(role = Role.Button, onClickLabel = "更多日程选项") { more = true },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Linen.Space.xs.dp)) {
                    Plain(title, Linen.Type.Heading.size.sp, weight = FontWeight.SemiBold, maxLines = 1,
                        modifier = Modifier.weight(1f, fill = false).semantics { heading() })
                    Chevron(expanded = true)
                }
            }
            AccountAction()
        }
        navigation()
        notice()
    }) {
        PageHeader(title, Modifier.padding(vertical = Linen.Space.s.dp), detail = subtitle,
            scope = scope, actions = actions,
            utilities = if (LocalMeAction.current == null) null else ({ AccountAction() }),
            navigationItems = tabs.size, navigation = navigation, toolbar = toolbar)
        notice()
    }
    if (more) PlainSheet(title, { more = false }) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
            Plain(subtitle, 14.sp, Ink.muted)
            scope?.invoke()
            actions()
        }
    }
}
