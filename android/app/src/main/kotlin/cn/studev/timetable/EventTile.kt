package cn.studev.timetable

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.CompactLabel
import cn.studev.app.marks
import cn.studev.world.*
import androidx.compose.material3.Text
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import cn.studev.app.tone

/** One thing on the line; what lies behind it shows beside it, so it needs no count of its own. */
@Composable internal fun EventTile(event: LineEvent, toneIndex: Int?, past: Boolean, modifier: Modifier, big: Boolean, changed: Boolean = false, labelTop: Dp = 0.dp, labelHeight: Dp? = null, compact: Boolean = false, onClick: () -> Unit) {
    val mark = marks()
    val tones = toneIndex?.let { tone(it) }
    val paper = Ink.paper
    fun faded(color: Color, amount: Float) = if (past) Color(color.red + (paper.red - color.red) * amount, color.green + (paper.green - color.green) * amount, color.blue + (paper.blue - color.blue) * amount) else color
    val done = event.task?.done != null
    val bg = when (event.kind) { "exam" -> mark.exam; "run", "task" -> paper; else -> faded(tones?.bg ?: Ink.sunken, .25f) }
    val fg = when (event.kind) { "exam" -> mark.onExam; "run" -> Ink.muted; "task" -> if (done) Ink.faint else Ink.text; else -> tones?.fg ?: Ink.text }
    val border = when (event.kind) { "exam" -> mark.exam; "run" -> Ink.line; "task" -> if (done) Ink.line else Ink.brand; else -> faded(tones?.border ?: Ink.line, .35f) }
    Box(modifier) {
        val lab = event.lab
        val time = if (big) "${hm(event.start)}–${hm(event.end)}" else ""
        val note = when {
            event.task != null -> ""
            big -> listOfNotNull(lab?.project, event.room?.let(Names::room)).filter { it.isNotBlank() }.joinToString(" · ")
            lab != null -> lab.room?.let(Names::roomShort) ?: Names.compactPlace(lab.short)
            else -> Names.roomShort(event.room)
        }
        val description = listOf(event.date.toString(), hm(event.start) + " 到 " + hm(event.end), event.name,
            event.lab?.short ?: Names.room(event.room)).filter { it.isNotBlank() }.joinToString("，")
        val body = Modifier.fillMaxSize().semantics { contentDescription = description }
        if (compact) {
            CompactLabel(event.short, if (event.kind == "exam") mark.exam else fg,
                body.clickable(role = Role.Button, onClick = onClick))
            return@Box
        }
        TileBox(if (big) event.name else event.short, note, bg, border, fg, body,
            big, onClick, strong = lab != null || event.task != null, time = time, changed = changed, labelTop = labelTop, labelHeight = labelHeight)
        if (changed && (labelHeight == null || labelHeight >= with(LocalDensity.current) { 14.sp.toDp() + 6.dp }))
            Box(Modifier.align(Alignment.TopEnd).offset(y = labelTop).padding(3.dp).clip(RoundedCornerShape(3.dp)).background(paper).padding(horizontal = 3.dp)) { Plain("改", 10.sp, mark.warning, FontWeight.SemiBold) }
    }
}
/** Dates, week labels and clock readings stay whole within their calendar cells. */
@Composable internal fun DayTime(text: String, color: Color, modifier: Modifier = Modifier, size: TextUnit = 11.5.sp, weight: FontWeight = FontWeight.Normal) {
    BasicText(text, modifier, style = TextStyle(color = color, fontSize = size, fontWeight = weight), maxLines = 1,
        autoSize = TextAutoSize.StepBased(minFontSize = 6.sp, maxFontSize = size))
}

/** The timeline fixes each card's height. Keep whole lines, reserving one for the complete time range. */
@Composable private fun DayLabel(name: String, time: String, note: String, color: Color, modifier: Modifier) {
    BoxWithConstraints(modifier, contentAlignment = Alignment.CenterStart) {
        val density = LocalDensity.current
        val nameHeight = with(density) { 19.sp.roundToPx() }
        val timeHeight = with(density) { 17.sp.roundToPx() }
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        if (height < nameHeight) return@BoxWithConstraints
        val showTime = height >= nameHeight + timeHeight
        val nameLines = ((height - if (showTime) timeHeight else 0) / nameHeight).coerceIn(1, if (note.isEmpty()) Int.MAX_VALUE else 2)
        Column {
            Text(name, color = color, style = TextStyle(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 19.sp),
                overflow = TextOverflow.Ellipsis, maxLines = nameLines)
            if (showTime) {
                val lines = ((height - nameLines * nameHeight) / timeHeight).coerceIn(1, 2)
                val style = TextStyle(fontSize = 12.5.sp, lineHeight = 17.sp)
                val inline = note.isNotEmpty() && rememberTextMeasurer().measure("$time · …", style, softWrap = false).size.width <= width
                if (inline) Text("$time · $note", color = color, style = style, overflow = TextOverflow.Ellipsis, maxLines = lines)
                else {
                    DayTime(time, color, size = 12.5.sp)
                    if (note.isNotEmpty() && lines > 1) Text(note, color = color, style = style, overflow = TextOverflow.Ellipsis, maxLines = 1)
                }
            }
        }
    }
}

@Composable internal fun TileBox(name: String, note: String, bg: Color, border: Color, fg: Color, modifier: Modifier, big: Boolean, onClick: (() -> Unit)?, strong: Boolean = false, time: String = "", changed: Boolean = false, labelTop: Dp = 0.dp, labelHeight: Dp? = null) {
    // A day reads as an agenda, as on the web: left-aligned on the course's tint with its bar at the edge; a tile on
    // the paper (a task, 早锻炼) keeps its outline, having no tint to stand on.
    if (big) {
        val shape = RoundedCornerShape(10.dp)
        val tinted = bg != Ink.paper
        var base = modifier.clip(shape).background(bg)
        if (!tinted || strong) base = base.border(if (strong) 2.dp else 1.dp, border, shape)
        Row(if (onClick != null) base.clickable(onClick = onClick) else base) {
            if (tinted) Box(Modifier.width(4.dp).fillMaxHeight().background(fg.copy(alpha = .6f)))
            val badge = if (changed) with(LocalDensity.current) { 10.sp.toDp() } else 0.dp
            val bounds = labelHeight?.let { Modifier.offset(y = labelTop).height(it) } ?: Modifier.fillMaxHeight()
            DayLabel(name, time, note, fg, bounds.fillMaxWidth().padding(start = if (tinted) 16.dp else 14.dp, end = 12.dp + badge))
        }
        return
    }
    val shape = RoundedCornerShape(7.dp)
    val cell = modifier.clip(shape).background(bg).border(if (strong) 2.dp else 1.dp, border, shape)
    val body = if (onClick != null) cell.clickable(onClick = onClick) else cell
    Box(body, contentAlignment = Alignment.TopCenter) {
        val density = LocalDensity.current
        if (labelHeight != null && labelHeight < with(density) { 16.sp.toDp() }) {
            if (labelHeight > 0.dp) CompactLabel(name, fg, Modifier.offset(y = labelTop).height(labelHeight).fillMaxWidth())
            return@Box
        }
        val room = labelHeight?.value?.div(density.fontScale) ?: 80f
        val lines = when {
            note.isEmpty() || room < 29 -> 0
            room >= 67 && note.length > 5 -> 2
            else -> 1
        }
        val nameLines = ((room - lines * 12 - 2) / 14).toInt().coerceIn(1, 3)
        val bounds = labelHeight?.let { Modifier.offset(y = labelTop).height(it).clearAndSetSemantics { } } ?: Modifier.fillMaxHeight()
        Column(bounds.fillMaxWidth().padding(horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(name, color = fg, textAlign = TextAlign.Center, style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, lineHeight = 14.sp), overflow = TextOverflow.Ellipsis, maxLines = nameLines)
            if (lines > 0) Text(note, color = fg, textAlign = TextAlign.Center, style = TextStyle(fontSize = 10.sp, lineHeight = 12.sp), overflow = TextOverflow.Ellipsis, maxLines = lines)
        }
    }
}
