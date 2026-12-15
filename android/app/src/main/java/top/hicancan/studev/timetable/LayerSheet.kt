package top.hicancan.studev.timetable

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.*
import top.hicancan.studev.app.CampusModel
import top.hicancan.studev.app.LayersCopy
import top.hicancan.studev.me.PersonalSettings
import top.hicancan.studev.world.CampusLine

@Composable
internal fun LayerSheet(settings: PersonalSettings, model: CampusModel, onClose: () -> Unit) {
    fun move(kind: String, by: Int) = model.settings.update { current ->
        val next = current.layers.toMutableList()
        val at = next.indexOf(kind)
        if (at < 0 || at + by !in next.indices) current
        else {
            next.add(at + by, next.removeAt(at))
            current.copy(layers = next)
        }
    }
    PlainSheet(LayersCopy.title, onClose) {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Plain(LayersCopy.help, 14.sp, Ink.muted, modifier = Modifier.padding(vertical = 8.dp))
            settings.layers.forEachIndexed { at, kind -> key(kind) {
                val name = LayersCopy.labels.getValue(kind)
                KeyRow(null, name, leading = {
                    Checkbox(kind !in settings.hiddenLayers, { selected ->
                        model.settings.update { current -> current.copy(hiddenLayers = CampusLine.LAYER_ORDER.filter {
                            if (it == kind) !selected else it in current.hiddenLayers
                        }) }
                    }, modifier = Modifier.semantics { contentDescription = name })
                }, trailing = {
                    Row {
                        TextAction(LayersCopy.up, { move(kind, -1) },
                            Modifier.widthIn(min = 48.dp).semantics { contentDescription = name + LayersCopy.up }, enabled = at > 0)
                        TextAction(LayersCopy.down, { move(kind, 1) },
                            Modifier.widthIn(min = 48.dp).semantics { contentDescription = name + LayersCopy.down }, enabled = at < settings.layers.lastIndex)
                    }
                })
            } }
            Plain(LayersCopy.reminders, 13.sp, Ink.muted, modifier = Modifier.padding(vertical = 8.dp))
            if (settings.layers != CampusLine.LAYER_ORDER) TextAction(LayersCopy.reset, {
                model.settings.update { it.copy(layers = CampusLine.LAYER_ORDER) }
            })
        }
    }
}
