package cn.studev.timetable

import cn.studev.design.LayersCopy
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import cn.studev.app.marks
import cn.studev.world.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material3.Icon
import androidx.compose.runtime.remember
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import dev.linen.ui.bottomHairline
import cn.studev.data.*
import java.time.LocalDate

@Composable internal fun WeekView(line: CampusLine, attending: CampusLine, day: LocalDate, now: Moment, record: ExamRecord?, ghosts: List<TeachingMeeting>, order: List<String>, unconfigured: Boolean, onDay: (LocalDate) -> Unit, onLayers: (() -> Unit)?, onOpen: (LineEvent) -> Unit) {
    val monday = day.minusDays((day.dayOfWeek.value - 1).toLong())
    val days = remember(monday) { (0L until 7L).map { monday.plusDays(it) } }
    val week = line.weekOf(monday)
    val events = remember(line, monday) { days.map(line::on) }
    val lineTones = remember(attending) { CourseTones.of(attending) }
    val hints = remember(line, week) { if (week != null) WeekPattern.offWeekLessons(line.meetings, week) else emptyList() }
    val shownGhosts = if (week != null) ghosts.filter { week in it.weeks } else emptyList()
    val dues = remember(line, monday) { days.map(line::dueOn) }
    val mask = days.indices.fold(0) { bits, i ->
        if (days[i] == day || days[i] == now.date || events[i].isNotEmpty() || dues[i].isNotEmpty() ||
            hints.any { it.day == i + 1 } || shownGhosts.any { it.weekday == i + 1 }) bits or (1 shl i) else bits
    }
    val axis = remember(line.periods) { WeekAxis(line.periods) }
    val period = remember(line.periods) { line.periods.associate { it.period to (clock(it.start) to clock(it.end)) } }
    val mark = marks()
    val hairline = Ink.line
    val soft = hairline.copy(alpha = .65f)
    val weekend = Ink.sunken.copy(alpha = .55f)
    val density = LocalDensity.current
    val axisWidth = 36.dp
    val shape = RoundedCornerShape(8.dp)
    BoxWithConstraints(Modifier.fillMaxSize().border(1.dp, hairline, shape).clip(shape)) {
        val wide = maxWidth >= 720.dp
        val frame = remember(events, mask, wide) { WeekFrame(events.flatten(), mask, wide) }
        val columns = frame.columns
        val width = (maxWidth - axisWidth).coerceAtLeast(0.dp) / columns
        val (from, until) = frame.bounds
        val live = now.date in days && now.min in from..until
        val short = maxHeight < 414.dp
        val hasDue = dues.any { it.isNotEmpty() }
        val header = if (short) 54.dp else 62.dp
        val height = (maxHeight - header).coerceAtLeast(0.dp)
        fun y(minutes: Int): Dp = height * axis[minutes]
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().height(header).bottomHairline(hairline)) {
                Column(Modifier.width(axisWidth).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                        val control = if (onLayers != null) Modifier.clickable(role = Role.Button, onClick = onLayers) else Modifier
                        Column(control.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            if (onLayers != null) Icon(Icons.Outlined.Layers, LayersCopy.title, Modifier.size(18.dp), tint = Ink.muted)
                            if (live) Plain(hm(now.min), 10.sp, mark.now, FontWeight.SemiBold, lineHeight = 12.sp)
                        }
                    }
                    if (hasDue) Plain("截止", 10.sp, Ink.muted, modifier = Modifier.height(21.dp))
                }
                days.take(columns).forEachIndexed { index, date ->
                    val today = date == now.date
                    val tasks = dues[index]
                    val color = if (today) Ink.brand else Ink.text
                    val stamp = line.holidays[date] ?: if (hasDue && short) date.dayOfMonth.toString() else "${date.monthValue}/${date.dayOfMonth}"
                    Column(Modifier.weight(1f).fillMaxHeight().background(if (index >= 5) weekend else Color.Transparent)) {
                        val dateButton = Modifier.weight(1f).fillMaxWidth().clickable(role = Role.Button) { onDay(date) }
                            .semantics { contentDescription = date.toString() + "，查看当天" }
                        if (hasDue && short) {
                            Row(dateButton, horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                                Plain(WEEKDAYS[index + 1], 11.sp, color, FontWeight.SemiBold, maxLines = 1)
                                Plain(stamp, 10.sp, color, maxLines = 1)
                            }
                        } else {
                            Column(dateButton, verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                                Plain(WEEKDAYS[index + 1], 12.sp, color, FontWeight.SemiBold, maxLines = 1)
                                Plain(stamp, 11.sp, if (today) Ink.brand else Ink.muted, maxLines = 1)
                            }
                        }
                        if (hasDue) Row(Modifier.height(22.dp).padding(horizontal = 1.dp)) {
                            tasks.firstOrNull()?.let { task ->
                                if (tasks.size == 1 || wide) Plain((if (task.done != null) "✓ " else "") + task.title, 10.sp, if (task.done != null) Ink.muted else Ink.text, maxLines = 1,
                                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(4.dp)).background(Ink.brand.copy(alpha = .09f))
                                        .clickable { onOpen(taskEvent(task, date)) }.padding(horizontal = 2.dp, vertical = 2.dp))
                                if (tasks.size > 1) Plain(if (wide) "+${tasks.size - 1}" else "${tasks.size} 项", 10.sp, Ink.brand,
                                    modifier = Modifier.clickable { onDay(date) }.semantics { contentDescription = "查看当天 ${tasks.size} 项待办到期" }.padding(2.dp))
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.width(axisWidth).fillMaxHeight().drawBehind { drawLine(hairline, Offset(size.width, 0f), Offset(size.width, size.height), 1f) }) {
                    for (item in line.periods) {
                        val (start, end) = period.getValue(item.period)
                        val slot = y(end) - y(start)
                        val available = slot.value / density.fontScale
                        Column(Modifier.fillMaxWidth().height(slot).offset(y = y(start)), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                            Plain(item.period.toString(), 11.sp, Ink.muted, FontWeight.SemiBold, lineHeight = 12.sp)
                            if (available >= 25) Plain(item.start, 10.sp, Ink.muted, lineHeight = 11.sp)
                            if (available >= 37) Plain(item.end, 10.sp, Ink.muted, lineHeight = 11.sp)
                        }
                    }
                }
                days.take(columns).forEachIndexed { index, date ->
                    val off = date in line.holidays
                    Box(Modifier.weight(1f).fillMaxHeight().drawBehind {
                        if (!off && index >= 5) drawRect(weekend)
                        if (off) { var x = -size.height; while (x < size.width) { drawLine(soft, Offset(x, size.height), Offset(x + size.height, 0f), 1f); x += 16.dp.toPx() } }
                        val rule = Size(size.width, 1.dp.roundToPx().toFloat())
                        for ((start, _) in period.values) {
                            drawRect(soft, Offset(0f, y(start).roundToPx().toFloat()), rule)
                        }
                    }) {
                        // A lesson off this week keeps its place in grey, not its course's colour, only where nothing is on that week.
                        hints.filter { hint -> hint.day == index + 1 && !off }.forEach { hint ->
                            val start = period[hint.periods.first()]?.first ?: return@forEach
                            val end = period[hint.periods.last()]?.second ?: return@forEach
                            if (events[index].any { it.start < end && start < it.end }) return@forEach
                            val event = line.meetingAround(hint.id, monday)
                            TileBox(event?.takeIf { it.name != Names.course(hint.course) }?.name ?: Names.courseShort(hint.course), hint.label, Ink.sunken, Ink.line, Ink.faint,
                                Modifier.padding(horizontal = 2.dp).fillMaxWidth().offset(y = y(start) + 1.dp).height(y(end) - y(start) - 2.dp), false, event?.let { found -> { onOpen(found) } })
                        }
                        // Everything on, at its own time, back to front: what is behind shows beside what is in front.
                        val layered = remember(events[index], order) { CampusLine.layers(events[index], order) }
                        for ((event, under, labelStart, labelEnd) in layered) {
                            val past = event.kind != "exam" && (date < now.date || date == now.date && event.end <= now.min)
                            val edge = minOf(width * .4f, (2 + under * 5).dp)
                            EventTile(event, CourseTones.toneOf(event, lineTones, line.courseMeetings), past,
                                Modifier.padding(start = 2.dp, end = edge).fillMaxWidth().offset(y = y(event.start)).height(maxOf(1.dp, y(event.end) - y(event.start))),
                                false, event.exam?.let { Exams.wasChanged(record, it) } == true,
                                y(labelStart) - y(event.start), y(labelEnd) - y(labelStart)) { onOpen(event) }
                        }
                        shownGhosts.filter { it.weekday == index + 1 }.forEach { meeting ->
                            val start = period.getValue(meeting.periods.first()).first
                            val end = period.getValue(meeting.periods.last()).second
                            val busy = (if (line === attending) events[index] else attending.on(date)).any { it.meeting?.id != meeting.id && it.start < end && start < it.end }
                            val color = if (busy) mark.danger else mark.free
                            TileBox(Names.courseShort(meeting.course.name), if (busy) "" else Names.roomShort(meeting.room), color.copy(alpha = .09f), color, color,
                                Modifier.padding(start = if (busy) width * .46f else 2.dp, end = 2.dp).fillMaxWidth().offset(y = y(start) + 1.dp).height(y(end) - y(start) - 2.dp), false, null)
                        }
                        if (live && date == now.date) {
                            val busy = events[index].any { it.start <= now.min && now.min < it.end }
                            Box(Modifier.fillMaxWidth().height(1.5.dp).offset(y = y(now.min)).background(if (busy) mark.now.copy(alpha = .38f) else mark.now))
                            Box(Modifier.size(8.dp).offset(x = (-1).dp, y = y(now.min) - 3.dp).clip(RoundedCornerShape(4.dp)).background(mark.now))
                        }
                    }
                }
            }
        }
        if (!hasDue && events.all { it.isEmpty() } && hints.isEmpty() && shownGhosts.isEmpty()) {
            val hidden = line !== attending && days.any { attending.on(it).isNotEmpty() || attending.dueOn(it).isNotEmpty() }
            Plain(when { hidden -> LayersCopy.weekHidden; unconfigured -> LayersCopy.weekStart; else -> LayersCopy.weekEmpty }, 14.sp, Ink.muted,
                modifier = Modifier.align(Alignment.Center).background(Ink.paper).padding(8.dp))
        }
    }
}
