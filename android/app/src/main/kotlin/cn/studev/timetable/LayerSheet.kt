package cn.studev.timetable

import cn.studev.design.LayersCopy
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import cn.studev.me.OrderEditor
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.*
import cn.studev.app.CampusModel
import cn.studev.me.PersonalSettings
import cn.studev.world.CampusLine

@Composable
internal fun LayerSheet(settings: PersonalSettings, model: CampusModel, back: (() -> Unit)? = null, onClose: () -> Unit) {
    PlainSheet(LayersCopy.title, onClose, back = back, backLabel = "返回") {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Plain(LayersCopy.help, 14.sp, Ink.muted, modifier = Modifier.padding(vertical = 8.dp))
            OrderEditor(settings.layers, settings.hiddenLayers, LayersCopy.labels,
                onOrder = { order -> model.settings.update { it.copy(layers = order) } },
                onHidden = { hidden -> model.settings.update { it.copy(hiddenLayers = CampusLine.LAYER_ORDER.filter(hidden::contains)) } })
            Plain(LayersCopy.reminders, 13.sp, Ink.muted, modifier = Modifier.padding(vertical = 8.dp))
            if (settings.layers != CampusLine.LAYER_ORDER) TextAction(LayersCopy.reset, {
                model.settings.update { it.copy(layers = CampusLine.LAYER_ORDER) }
            })
        }
    }
}
