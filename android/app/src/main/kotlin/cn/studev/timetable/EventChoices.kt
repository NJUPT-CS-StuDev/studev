package cn.studev.timetable

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import cn.studev.design.PlanningCopy as Words
import cn.studev.me.CampusSettings
import cn.studev.world.*
import dev.linen.ui.*

private val rules = listOf("must" to Words.must, "prefer" to Words.prefer, "allow" to Words.allow)

@Composable
private fun Rules(selected: String, pick: (String) -> Unit) {
    BoxWithConstraints {
        if (maxWidth >= (92 + 156 * LocalDensity.current.fontScale).dp) Choice(rules, selected, pick)
        else Column(Modifier.selectableGroup()) {
            for ((key, text) in rules) Row(
                Modifier.fillMaxWidth().heightIn(min = 44.dp).selectable(key == selected, role = Role.RadioButton) { pick(key) },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                RadioButton(key == selected, null)
                Plain(text, 14.sp)
            }
        }
    }
}

@Composable
fun EventChoices(event: LineEvent, line: CampusLine, store: CampusSettings, overlaps: List<LineEvent>) {
    val settings by store.state.collectAsStateWithLifecycle()
    val term = line.term.term
    val sitting = settings.events[Schedule.key(event, term)]
    val lab = event.kind == "lab"
    val repeat = lab || event.kind == "class"
    val inherited = if (repeat) settings.events[Schedule.key(event, term, true)]?.avoid else null
    val current = Schedule.preference(event, term, settings.events)
    var open by remember(event.id) { mutableStateOf(false) }
    var series by remember(event.id) { mutableStateOf(event.kind == "class" && sitting?.avoid == null) }
    fun change(whole: Boolean, edit: (EventPreference) -> EventPreference) = store.update {
        it.copy(events = Schedule.change(event, term, it.events, whole, edit))
    }
    fun choose(value: String?) = change(series) { it.copy(avoid = value) }

    KeyRow(null, Words.title, trailing = {
        Plain(Words.labels.getValue(current.avoid!!), 13.5.sp, Ink.muted)
        Icon(if (open) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
            null, Modifier.size(16.dp), tint = Ink.muted)
    }, onClick = { open = !open })
    if (open) Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (repeat) Choice(listOf("once" to Words.once, "series" to if (lab) Words.lab else Words.course),
            if (series) "series" else "once") { series = it == "series" }
        val picked = if (series) inherited ?: Schedule.defaultAvoid(event) else current.avoid!!
        Rules(picked, ::choose)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Plain(Words.labels.getValue(picked + "Note"), 13.sp, Ink.muted, modifier = Modifier.weight(1f))
            if ((if (series) inherited else sitting?.avoid) != null) {
                val reset = if (series || inherited == null) Words.reset else if (lab) Words.followLab else Words.followCourse
                TextAction(reset, { choose(null) })
            }
        }
    }
    if (event.kind !in settings.hiddenLayers && overlaps.any { it.kind !in settings.hiddenLayers }) {
        val pinned = sitting?.layer != null
        KeyRow(null, Words.overlap, trailing = {
            Plain(if (pinned) Words.unpin else Words.pin, 13.5.sp, Ink.brand)
        }, onClick = { change(false) { it.copy(layer = if (pinned) null else System.currentTimeMillis()) } })
    }
}
