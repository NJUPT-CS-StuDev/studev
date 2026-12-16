package cn.studev.me

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.NavEntry
import dev.linen.ui.LineIcon
import cn.studev.design.OrderingCopy
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.topHairline

@Composable
internal fun OrderEditor(
    order: List<String>, hidden: Collection<String>, labels: Map<String, String>,
    icons: Map<String, NavEntry> = emptyMap(),
    onOrder: (List<String>) -> Unit, onHidden: (Set<String>) -> Unit,
) {
    order.forEachIndexed { at, id -> key(id) {
        val name = labels.getValue(id)
        val shown = id !in hidden
        Row(Modifier.fillMaxWidth().topHairline(Ink.line), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).heightIn(min = 48.dp).toggleable(shown, role = Role.Checkbox) {
                onHidden(if (it) hidden.toSet() - id else hidden.toSet() + id)
            }, verticalAlignment = Alignment.CenterVertically) {
                Checkbox(shown, null)
                Spacer(Modifier.width(12.dp))
                icons[id]?.let { LineIcon(it.icon); Spacer(Modifier.width(10.dp)) }
                Plain(name, 15.sp)
            }
            @Composable fun Move(by: Int, icon: String, label: String) {
                val enabled = at + by in order.indices
                IconButton(enabled = enabled, modifier = Modifier.semantics { contentDescription = name + label },
                    onClick = { onOrder(order.toMutableList().apply { add(at + by, removeAt(at)) }) }) {
                    LineIcon(icon, color = if (enabled) Ink.muted else Ink.muted.copy(alpha = .35f))
                }
            }
            Move(-1, "ArrowUp", OrderingCopy.up)
            Move(1, "ArrowDown", OrderingCopy.down)
        }
    } }
}
