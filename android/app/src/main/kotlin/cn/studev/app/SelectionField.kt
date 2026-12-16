package cn.studev.app

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.Chevron
import dev.linen.ui.Ink
import dev.linen.ui.Linen
import dev.linen.ui.Plain

/** A labelled field fills its row. An inline filter only needs its current value. */
@Composable internal fun <T> SelectionField(
    label: String?, value: T, options: List<Pair<T, String>>,
    modifier: Modifier = Modifier, onChange: (T) -> Unit,
) {
    var expanded by remember(value) { mutableStateOf(false) }
    val selectedLabel = options.firstOrNull { it.first == value }?.second ?: options.firstOrNull()?.second ?: value?.toString().orEmpty()
    Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        if (label != null) Plain(label, 12.sp, Ink.muted)
        Box {
            Surface(
                onClick = { expanded = true }, enabled = options.isNotEmpty(),
                modifier = Modifier.semantics { if (label != null) contentDescription = "$label：$selectedLabel" },
                shape = RoundedCornerShape(Linen.Radius.control.dp), color = Ink.paper, border = BorderStroke(1.dp, Ink.line),
            ) {
                Row((if (label == null) Modifier else Modifier.fillMaxWidth()).heightIn(min = Linen.Size.target.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Plain(selectedLabel, 13.sp, Ink.text, modifier = if (label == null) Modifier else Modifier.weight(1f), maxLines = 1)
                    Chevron(expanded = true)
                }
            }
            DropdownMenu(expanded, { expanded = false }, containerColor = Ink.paper) {
                options.forEach { (key, text) ->
                    DropdownMenuItem({ Plain(text, 14.sp, if (key == value) Ink.brand else Ink.text) }, { expanded = false; onChange(key) },
                        modifier = Modifier.semantics { selected = key == value })
                }
            }
        }
    }
}
