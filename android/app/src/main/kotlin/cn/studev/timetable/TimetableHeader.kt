package cn.studev.timetable

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import dev.linen.ui.Chevron
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.TextAction
import dev.linen.ui.TextTabs
import dev.linen.ui.bottomHairline
import cn.studev.app.CampusHeader
import cn.studev.design.ScheduleCopy

@Composable
internal fun TimetableHeader(
    title: String, subtitle: String, scale: String, mine: Boolean,
    term: String, terms: List<Pair<String, String>>, onTerm: (String) -> Unit,
    onMyTimetable: () -> Unit, onSchedule: () -> Unit,
    onSelect: (String) -> Unit, onShift: (Long) -> Unit, onToday: () -> Unit
) {
    val tabs = listOf("day" to "天", "week" to "周", "term" to "学期", "exam" to "考试") +
        if (mine) listOf("list" to ScheduleCopy.todo) else emptyList()
    val fontScale = LocalDensity.current.fontScale
    val week = scale == "week"
    @Composable fun RowScope.Actions() {
        if (terms.size > 1 && scale != "term" && scale != "list") Box {
            var open by remember { mutableStateOf(false) }
            Row(Modifier.clickable(role = Role.Button, onClickLabel = "切换学期") { open = true }
                .heightIn(min = 40.dp).semantics { contentDescription = "切换学期，$term" },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Plain(term, 13.5.sp, Ink.muted)
                Chevron(expanded = true)
            }
            DropdownMenu(open, { open = false }, containerColor = Ink.paper) {
                for ((id, label) in terms) DropdownMenuItem(text = { Plain(label, 14.sp) },
                    onClick = { open = false; onTerm(id) })
            }
        }
        Plain(subtitle, 13.5.sp, Ink.muted, modifier = Modifier.weight(1f))
        if (mine) TextAction(ScheduleCopy.management, onSchedule)
    }
    @Composable fun Dates() {
        Row(verticalAlignment = Alignment.CenterVertically) {
            WeekStep("上一周", "‹") { onShift(-7) }
            TextAction("今天", onToday, muted = true)
            WeekStep("下一周", "›") { onShift(7) }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        val inline = mine && week && maxWidth >= maxOf(660.dp, 250.dp + 310.dp * fontScale)
        val room = maxWidth >= 340.dp * fontScale
        val gap = if (maxWidth >= 448.dp) 20.dp else 10.dp
        Column {
            if (mine) CampusHeader {
                Plain(title, 22.sp, weight = FontWeight.SemiBold, maxLines = 1)
                if (inline) Actions()
            } else {
                CampusHeader { Plain("‹ 我的课表", 13.sp, Ink.muted, modifier = Modifier.clickable(onClick = onMyTimetable).padding(vertical = 10.dp)) }
                Plain(title, 22.sp, weight = FontWeight.SemiBold, maxLines = 2)
            }
            if (!inline) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { Actions() }
            Row(Modifier.fillMaxWidth().bottomHairline(Ink.line), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { TextTabs(tabs, scale, gap = gap, onSelect = onSelect) }
                if (week && room) Dates()
            }
            if (week && !room) Box(Modifier.align(Alignment.End)) { Dates() }
        }
    }
}

@Composable
private fun WeekStep(label: String, glyph: String, action: () -> Unit) {
    Box(Modifier.size(36.dp).clickable(role = Role.Button, onClick = action)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Plain(glyph, 22.sp, Ink.muted)
    }
}
