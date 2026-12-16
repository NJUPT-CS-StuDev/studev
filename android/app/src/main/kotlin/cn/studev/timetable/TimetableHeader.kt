package cn.studev.timetable

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import cn.studev.app.AccountAction
import cn.studev.app.LocalMeAction
import cn.studev.design.ScheduleCopy
import dev.linen.ui.StepAction
import dev.linen.ui.ToolAction
import dev.linen.ui.TextPicker
import dev.linen.ui.ChoiceOption
import dev.linen.ui.Linen
import dev.linen.ui.PageHeader
import dev.linen.ui.TextAction
import dev.linen.ui.TextTabs

@Composable
internal fun TimetableHeader(
    title: String, subtitle: String, scale: String, mine: Boolean,
    term: String, terms: List<ChoiceOption<String>>, onTerm: (String) -> Unit,
    onMyTimetable: () -> Unit, onSchedule: () -> Unit,
    onSelect: (String) -> Unit, onShift: (Long) -> Unit, onToday: () -> Unit,
) {
    val tabs = listOf("day" to "天", "week" to "周", "term" to "学期", "exam" to "考试") +
        if (mine) listOf("list" to ScheduleCopy.todo) else emptyList()
    PageHeader(title, Modifier.padding(vertical = Linen.Space.s.dp), detail = subtitle,
        scope = if (scale == "list" || terms.size < 2) null else ({
            TextPicker("切换学期", term, terms, onChange = onTerm)
        }),
        actions = {
            if (mine) ToolAction(ScheduleCopy.management, "Sliders", onClick = onSchedule)
            else ToolAction("我的课表", "CalendarDays", onClick = onMyTimetable)
        },
        utilities = if (LocalMeAction.current == null) null else ({ AccountAction() }),
        navigationItems = tabs.size, navigation = {
            BoxWithConstraints {
                // PageHeader reserves one touch target per tab before wrapping the week controls.
                TextTabs(tabs, scale, gap = if (maxWidth < Linen.Layout.compact.dp) 0.dp else Linen.Space.m.dp, onSelect = onSelect)
            }
        },
        toolbar = if (scale != "week") null else ({
            Row(verticalAlignment = Alignment.CenterVertically) {
                StepAction("上一周", previous = true) { onShift(-7) }
                TextAction("今天", onToday, muted = true)
                StepAction("下一周", previous = false) { onShift(7) }
            }
        }),
    )
}
