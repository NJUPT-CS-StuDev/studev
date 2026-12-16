package cn.studev.timetable

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import dev.linen.ui.Choice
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
internal fun SemesterChoice(terms: List<Pair<String, String>>, term: String, onTerm: (String) -> Unit) {
    Box(Modifier.horizontalScroll(rememberScrollState()).semantics { contentDescription = "切换学期" }) {
        Choice(terms, term, onTerm)
    }
}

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
    val switch = terms.size > 1 && scale != "term" && scale != "list"
    @Composable fun Summary() = Plain(subtitle, 13.5.sp, Ink.muted)
    @Composable fun Dates() {
        Row(verticalAlignment = Alignment.CenterVertically) {
            WeekStep("上一周", "‹") { onShift(-7) }
            TextAction("今天", onToday, muted = true)
            WeekStep("下一周", "›") { onShift(7) }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        val inline = mine && week && switch && maxWidth >= maxOf(680.dp, 290.dp + 360.dp * fontScale)
        val besideTitle = mine && switch && maxWidth >= 260.dp * fontScale
        val room = maxWidth >= 340.dp * fontScale
        val gap = if (maxWidth >= 448.dp) 20.dp else 10.dp
        Column {
            if (mine) CampusHeader {
                Plain(title, 22.sp, weight = FontWeight.SemiBold, maxLines = 1)
                if (besideTitle) Summary()
                if (inline) {
                    Spacer(Modifier.weight(1f))
                    SemesterChoice(terms, term, onTerm)
                    TextAction(ScheduleCopy.management, onSchedule)
                }
            } else {
                CampusHeader { Plain("‹ 我的课表", 13.sp, Ink.muted, modifier = Modifier.clickable(onClick = onMyTimetable).padding(vertical = 10.dp)) }
                Plain(title, 22.sp, weight = FontWeight.SemiBold, maxLines = 2)
            }
            if (!inline) {
                if (switch) {
                    if (!besideTitle) Summary()
                    FlowRow(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween,
                        itemVerticalAlignment = Alignment.CenterVertically) {
                        SemesterChoice(terms, term, onTerm)
                        if (mine) TextAction(ScheduleCopy.management, onSchedule)
                    }
                } else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) { Summary() }
                    if (mine) TextAction(ScheduleCopy.management, onSchedule)
                }
            }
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
