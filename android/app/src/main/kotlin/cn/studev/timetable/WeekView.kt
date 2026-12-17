package cn.studev.timetable

import cn.studev.design.LayersCopy
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import cn.studev.app.Navigation
import dev.linen.ui.LineIcon
import dev.linen.ui.TrackSpan
import cn.studev.world.*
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
    val layerIcon = 18.dp
    val clockLine = 12.sp
    val digitLine = with(density) { clockLine.toDp() }
    val stampUnit = with(density) { 11.sp.toDp() }
    val compactHeight = maxOf(26.dp, with(density) { 18.sp.toDp() })
    val hasDue = dues.any { it.isNotEmpty() }
    val axisWidth = maxOf(36.dp, with(density) { 10.sp.toDp() } * 2.8f)
    val shape = RoundedCornerShape(8.dp)
    BoxWithConstraints(Modifier.fillMaxSize().border(1.dp, hairline, shape).clip(shape)) {
        val wide = maxWidth >= 720.dp
        val frame = remember(events, mask, wide) { WeekFrame(events.flatten(), mask, wide) }
        val columns = frame.columns
        // All tracks share the same horizontal viewport, even at very large font scales.
        val tableWidth = maxOf(maxWidth, axisWidth + stampUnit * 1.4f * columns)
        val width = (tableWidth - axisWidth) / columns
        val (from, until) = frame.bounds
        val live = now.date in days && now.min in from..until
        val short = maxHeight < 414.dp
        // Keep the day number legible even when a full month/day no longer fits.
        // Wide, shallow cells can put the weekday and date on the same line.
        val inline = short && width >= stampUnit * 4
        val fullDate = width >= stampUnit * (if (inline) 5.6f else 2.9f)
        val dueHeight = if (hasDue) maxOf(22.dp, with(density) { 14.sp.toDp() } + 4.dp) else 0.dp
        val dateHeight = with(density) { if (inline) 16.sp.toDp() else 16.sp.toDp() + 14.sp.toDp() }
        // The corner and the dates share one row. A deadline occupies a separate row
        // and cannot borrow space from the clock, even when dates fit on one line.
        val corner = (if (onLayers != null) layerIcon else 0.dp) + (if (live) digitLine else 0.dp)
        val header = maxOf(if (inline) 36.dp else if (short) 54.dp else 62.dp, maxOf(corner, dateHeight) + 6.dp + dueHeight)
        // One shared scale for the entire week. Keep one readable line in a two-period class
        // even at accessibility sizes, with the dates pinned while the time grid scrolls.
        val viewport = (maxHeight - header).coerceAtLeast(0.dp)
        val shortestPair = remember(axis, period) {
            period.values.zipWithNext { a, b -> axis[b.second] - axis[a.first] }.minOrNull() ?: 1f
        }
        val height = maxOf(viewport, (digitLine + 2.dp) / shortestPair)
        fun y(minutes: Int): Dp = height * axis[minutes]
        val gridLines = period.values.map { (start, _) -> y(start) }
        // If even one readable row cannot fit, let the whole table scroll together.
        val pin = viewport >= maxOf(compactHeight, digitLine * 2)
        val horizontal = if (tableWidth > maxWidth) Modifier.horizontalScroll(rememberScrollState()) else Modifier
        val table = if (pin) horizontal else horizontal.verticalScroll(rememberScrollState())
        Column(table.width(tableWidth)) {
            Row(Modifier.fillMaxWidth().height(header).bottomHairline(hairline)) {
                Column(Modifier.width(axisWidth).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                        val control = if (onLayers != null) Modifier.clickable(role = Role.Button, onClick = onLayers) else Modifier
                        Column(control.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            if (onLayers != null) LineIcon(Navigation.entries.getValue("layers").icon, Modifier.semantics { contentDescription = LayersCopy.title }, size = layerIcon)
                            if (live) Plain(hm(now.min), 10.sp, mark.now, FontWeight.SemiBold, maxLines = 1, lineHeight = clockLine)
                        }
                    }
                    if (hasDue) Box(Modifier.height(dueHeight), contentAlignment = Alignment.Center) { Plain("截止", 10.sp, Ink.muted, maxLines = 1) }
                }
                days.take(columns).forEachIndexed { index, date ->
                    val today = date == now.date
                    val tasks = dues[index]
                    val color = if (today) Ink.brand else Ink.text
                    val weekday = WEEKDAYS[index + 1].let { if (width < stampUnit * 2.8f) it.takeLast(1) else it }
                    val holiday = line.holidays[date]
                    val stamp = when {
                        holiday != null && width >= stampUnit * (holiday.length + if (inline) 3 else 0) -> holiday
                        fullDate -> "${date.monthValue}/${date.dayOfMonth}"
                        else -> date.dayOfMonth.toString()
                    }
                    Column(Modifier.weight(1f).fillMaxHeight().background(if (index >= 5) weekend else Color.Transparent)) {
                        val dateButton = Modifier.weight(1f).fillMaxWidth().clickable(role = Role.Button) { onDay(date) }
                            .semantics { contentDescription = listOfNotNull(date.toString(), holiday, "查看当天").joinToString("，") }
                        if (inline) {
                            Row(dateButton, horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                                Plain(weekday, 11.sp, color, FontWeight.SemiBold, maxLines = 1)
                                Plain(stamp, 10.sp, if (today) Ink.brand else Ink.muted, maxLines = 1)
                            }
                        } else {
                            Column(dateButton, verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                                Plain(weekday, 12.sp, color, FontWeight.SemiBold, maxLines = 1, lineHeight = 16.sp)
                                Plain(stamp, 11.sp, if (today) Ink.brand else Ink.muted, maxLines = 1, lineHeight = 14.sp)
                            }
                        }
                        if (hasDue) Row(Modifier.height(dueHeight).padding(horizontal = 1.dp), verticalAlignment = Alignment.CenterVertically) {
                            tasks.firstOrNull()?.let { task ->
                                if (tasks.size == 1 || wide) Plain((if (task.done != null) "✓ " else "") + task.title, 10.sp, if (task.done != null) Ink.muted else Ink.text, maxLines = 1,
                                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(4.dp)).background(Ink.brand.copy(alpha = .09f))
                                        .clickable { onOpen(taskEvent(task, date)) }.padding(horizontal = 2.dp, vertical = 2.dp))
                                if (tasks.size > 1) Plain(if (wide) "+${tasks.size - 1}" else "${tasks.size} 项", 10.sp, Ink.brand, maxLines = 1,
                                    modifier = Modifier.clickable { onDay(date) }.semantics { contentDescription = "查看当天 ${tasks.size} 项待办到期" }.padding(2.dp))
                            }
                        }
                    }
                }
            }
            val grid = if (pin && height > viewport) Modifier.verticalScroll(rememberScrollState()) else Modifier
            Row(grid.fillMaxWidth().height(height)) {
                Box(Modifier.width(axisWidth).fillMaxHeight().drawBehind { drawLine(hairline, Offset(size.width, 0f), Offset(size.width, size.height), 1f) }) {
                    var labelEnd = 0.dp
                    for (item in line.periods) {
                        val (start, end) = period.getValue(item.period)
                        val slot = y(end) - y(start)
                        // Skip crowded ruler labels without shifting any period or event.
                        val labelHeight = maxOf(slot, digitLine)
                        val top = y(start) + (slot - labelHeight) / 2
                        if (top < labelEnd || top + labelHeight > height) continue
                        labelEnd = top + labelHeight
                        Column(Modifier.fillMaxWidth().height(labelHeight).offset(y = top), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                            Plain(item.period.toString(), 11.sp, Ink.muted, FontWeight.SemiBold, lineHeight = 12.sp)
                            if (slot >= digitLine + stampUnit + 2.dp) Plain(item.start, 10.sp, Ink.muted, maxLines = 1, lineHeight = 11.sp)
                            if (slot >= digitLine + stampUnit * 2 + 3.dp) Plain(item.end, 10.sp, Ink.muted, maxLines = 1, lineHeight = 11.sp)
                        }
                    }
                }
                days.take(columns).forEachIndexed { index, date ->
                    val off = date in line.holidays
                    Box(Modifier.weight(1f).fillMaxHeight().drawBehind {
                        if (!off && index >= 5) drawRect(weekend)
                        if (off) { var x = -size.height; while (x < size.width) { drawLine(soft, Offset(x, size.height), Offset(x + size.height, 0f), 1f); x += 16.dp.toPx() } }
                        val rule = Size(size.width, 1.dp.roundToPx().toFloat())
                        for (gridLine in gridLines) {
                            drawRect(soft, Offset(0f, gridLine.roundToPx().toFloat()), rule)
                        }
                    }) {
                        // Only empty intervals are available for labels, including around previews and off-week lessons.
                        val layered = remember(events[index], order) { CampusLine.layers(events[index], order) }
                        val spans = layered.map { TrackSpan(y(it.event.start), y(it.event.end)) }
                        fun projected(periods: List<Int>) = TrackSpan(y(period.getValue(periods.first()).first), y(period.getValue(periods.last()).second))
                        val previews = shownGhosts.filter { it.weekday == index + 1 }
                        val availableHints = hints.filter { hint ->
                            if (hint.day != index + 1 || off) return@filter false
                            val start = period[hint.periods.first()]?.first ?: return@filter false
                            val end = period[hint.periods.last()]?.second ?: return@filter false
                            events[index].none { it.start < end && start < it.end }
                        }
                        val occupied = spans + previews.map { projected(it.periods) } + availableHints.map { projected(it.periods) }
                        availableHints.forEach { hint ->
                            val span = projected(hint.periods)
                            val event = line.meetingAround(hint.id, monday)
                            val space = span.length - 2.dp
                            TileBox(event?.takeIf { it.name != Names.course(hint.course) }?.name ?: line.short(hint.course), hint.label, Ink.sunken, Ink.line, Ink.faint,
                                Modifier.padding(horizontal = 2.dp).fillMaxWidth().offset(y = span.start + 1.dp).height(space)
                                    .semantics { contentDescription = "${hint.course}，${hint.label}" },
                                false, event?.let { found -> { onOpen(found) } }, labelHeight = space)
                        }
                        // Everything on, at its own time, back to front: what is behind shows beside what is in front.
                        layered.forEachIndexed { i, (event, under, labelStart, labelEnd) ->
                            val past = event.kind != "exam" && (date < now.date || date == now.date && event.end <= now.min)
                            val edge = minOf(width * .4f, (2 + under * 5).dp)
                            val span = spans[i]
                            val compact = span.length < compactHeight && labelStart == event.start && labelEnd == event.end
                            val box = if (compact) span.anchoredLabel(compactHeight, height, occupied, gridLines) else span
                            EventTile(event, CourseTones.toneOf(event, lineTones, line.courseMeetings), past,
                                Modifier.padding(start = 2.dp, end = edge).fillMaxWidth().offset(y = box.start).height(maxOf(1.dp, box.length)),
                                false, event.exam?.let { Exams.wasChanged(record, it) } == true,
                                y(labelStart) - span.start, y(labelEnd) - y(labelStart), compact) { onOpen(event) }
                        }
                        previews.forEach { meeting ->
                            val start = period.getValue(meeting.periods.first()).first
                            val end = period.getValue(meeting.periods.last()).second
                            val busy = (if (line === attending) events[index] else attending.on(date)).any { it.meeting?.id != meeting.id && it.start < end && start < it.end }
                            val color = if (busy) mark.danger else mark.free
                            val space = y(end) - y(start) - 2.dp
                            TileBox(line.short(meeting.course.name), if (busy) "" else Names.roomShort(meeting.room), color.copy(alpha = .09f), color, color,
                                Modifier.padding(start = if (busy) width * .46f else 2.dp, end = 2.dp).fillMaxWidth().offset(y = y(start) + 1.dp).height(space)
                                    .semantics { contentDescription = meeting.course.name + if (busy) "，时间冲突" else "，课程预览" },
                                false, null, labelHeight = space)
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
