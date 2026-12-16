package cn.studev.timetable

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import cn.studev.design.PlanningCopy as Words
import cn.studev.me.CampusSettings
import cn.studev.world.*
import dev.linen.ui.*

private val rules = listOf(ChoiceOption("must", Words.must), ChoiceOption("prefer", Words.prefer), ChoiceOption("allow", Words.allow))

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

    Disclosure(open, Modifier.topHairline(Ink.line), onChange = { open = it }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Plain(Words.title, 14.sp, modifier = Modifier.weight(1f))
            Plain(Words.labels.getValue(current.avoid!!), 13.5.sp, Ink.muted)
        }
    }
    if (open) Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (repeat) Choice("应用范围", listOf(ChoiceOption("once", Words.once), ChoiceOption("series", if (lab) Words.lab else Words.course)),
            if (series) "series" else "once") { series = it == "series" }
        val picked = if (series) inherited ?: Schedule.defaultAvoid(event) else current.avoid!!
        Choice(Words.title, rules, picked, onSelect = ::choose)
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
