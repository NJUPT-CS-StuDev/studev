package cn.studev.timetable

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
import androidx.compose.material3.Text
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import cn.studev.app.tone

/** One thing on the line; what lies behind it shows beside it, so it needs no count of its own. */
@Composable internal fun EventTile(event: LineEvent, toneIndex: Int?, past: Boolean, modifier: Modifier, big: Boolean, changed: Boolean = false, labelTop: Dp = 0.dp, labelHeight: Dp? = null, onClick: () -> Unit) {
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
        val note = if (big) "${hm(event.start)}–${hm(event.end)}${if (lab != null) " · ${lab.project}" else ""}${if (event.room != null) " · ${Names.room(event.room)}" else ""}"
            else if (lab != null) lab.room?.let(Names::roomShort) ?: Names.compactPlace(lab.short) else Names.roomShort(event.room)
        TileBox(if (big) event.name else event.short, if (event.task != null) (if (big) "${hm(event.start)}–${hm(event.end)}" else "") else note, bg, border, fg, Modifier.fillMaxSize().semantics { contentDescription = listOf(event.date.toString(), hm(event.start) + " 到 " + hm(event.end), event.name, event.lab?.short ?: Names.room(event.room)).filter { it.isNotBlank() }.joinToString("，") }, big, onClick, strong = lab != null || event.task != null, labelTop = labelTop, labelHeight = labelHeight)
        if (changed) Box(Modifier.align(Alignment.TopEnd).padding(3.dp).clip(RoundedCornerShape(3.dp)).background(paper).padding(horizontal = 3.dp)) { Plain("改", 10.sp, mark.warning, FontWeight.SemiBold) }
    }
}
@Composable internal fun TileBox(name: String, note: String, bg: Color, border: Color, fg: Color, modifier: Modifier, big: Boolean, onClick: (() -> Unit)?, strong: Boolean = false, labelTop: Dp = 0.dp, labelHeight: Dp? = null) {
    // A day reads as an agenda, as on the web: left-aligned on the course's tint with its bar at the edge; a tile on
    // the paper (a task, 早锻炼) keeps its outline, having no tint to stand on.
    if (big) {
        val shape = RoundedCornerShape(10.dp)
        val tinted = bg != Ink.paper
        var base = modifier.clip(shape).background(bg)
        if (!tinted || strong) base = base.border(if (strong) 2.dp else 1.dp, border, shape)
        Row(if (onClick != null) base.clickable(onClick = onClick) else base) {
            if (tinted) Box(Modifier.width(4.dp).fillMaxHeight().background(fg.copy(alpha = .6f)))
            Column(Modifier.fillMaxSize().padding(start = if (tinted) 16.dp else 14.dp, end = 12.dp, top = 6.dp, bottom = 6.dp), verticalArrangement = Arrangement.Center) {
                Text(name, color = fg, style = TextStyle(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 19.sp), maxLines = 2)
                if (note.isNotEmpty()) Text(note, color = fg, style = TextStyle(fontSize = 12.5.sp, lineHeight = 17.sp), maxLines = 2)
            }
        }
        return
    }
    val shape = RoundedCornerShape(7.dp)
    val cell = modifier.clip(shape).background(bg).border(if (strong) 2.dp else 1.dp, border, shape)
    val body = if (onClick != null) cell.clickable(onClick = onClick) else cell
    Box(body, contentAlignment = Alignment.TopCenter) {
        // A tiny block still opens the event and keeps its full accessible name.
        val density = LocalDensity.current
        if (labelHeight != null && labelHeight < with(density) { 12.sp.toDp() }) return@Box
        val room = labelHeight?.value?.div(density.fontScale) ?: 80f
        val lines = when {
            note.isEmpty() || room < 29 -> 0
            room >= 67 && note.length > 5 -> 2
            else -> 1
        }
        val nameLines = ((room - lines * 12 - 2) / 14).toInt().coerceIn(1, 3)
        val bounds = labelHeight?.let { Modifier.offset(y = labelTop).height(it).clearAndSetSemantics { } } ?: Modifier.fillMaxHeight()
        Column(bounds.fillMaxWidth().padding(horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(name, color = fg, textAlign = TextAlign.Center, style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, lineHeight = if (room < 14) 12.sp else 14.sp), overflow = TextOverflow.Ellipsis, maxLines = nameLines)
            if (lines > 0) Text(note, color = fg, textAlign = TextAlign.Center, style = TextStyle(fontSize = 10.sp, lineHeight = 12.sp), overflow = TextOverflow.Ellipsis, maxLines = lines)
        }
    }
}
