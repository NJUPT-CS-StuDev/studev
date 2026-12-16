package cn.studev.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.platform.LocalDensity
import dev.linen.ui.Linen
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.linen.ui.ChoiceOption
import dev.linen.ui.Ink
import dev.linen.ui.PickerSearch
import dev.linen.ui.Plain
import dev.linen.ui.SelectionField

/** Two short fields can share a row only if a label and its affordance have room in each column. */
@Composable internal fun PickerGrid(modifier: Modifier = Modifier, fields: @Composable (Modifier) -> Unit) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val space = Linen.Space.m.dp
        val minimum = with(LocalDensity.current) { 100.sp.toDp() } + Linen.Size.target.dp
        FlowRow(maxItemsInEachRow = if (maxWidth >= minimum * 2 + space) 2 else 1,
            horizontalArrangement = Arrangement.spacedBy(space), verticalArrangement = Arrangement.spacedBy(space)) {
            fields(Modifier.weight(1f))
        }
    }
}

/** Captions stay visible when several filters have the same selected label. */
@Composable internal fun <T> FormPicker(
    label: String, value: T, options: List<ChoiceOption<T>>, modifier: Modifier = Modifier,
    search: PickerSearch? = null, onChange: (T) -> Unit,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Plain(label, 12.sp, Ink.muted)
        SelectionField(label, value, options, search = search, onChange = onChange)
    }
}
