package top.hicancan.studev.app

import dev.linen.ui.Ink
import dev.linen.ui.Linen
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

val LocalMeAction = staticCompositionLocalOf<(() -> Unit)?> { null }

/** Content and account share one measured row; the name gives way before the page controls. */
@Composable fun CampusHeader(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    val openMe = LocalMeAction.current
    BoxWithConstraints(modifier.fillMaxWidth().height(Tokens.Size.header.dp)) {
        val labelWidth = (maxWidth.value - Tokens.Size.headerContent - Tokens.Size.headerGap - Tokens.Size.accountBase).coerceAtMost(Tokens.Size.accountNameMax.toFloat())
        Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Size.headerGap.dp)) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), content = content)
            if (openMe != null) Surface(openMe, Modifier.height(Linen.Size.search.dp).widthIn(min = Linen.Size.target.dp).testTag("me"), shape = RoundedCornerShape(Linen.Radius.pill.dp), color = Ink.sunken) {
                MeAvatar(labelWidth.takeIf { it >= Tokens.Size.accountNameMin }?.dp)
            }
        }
    }
}
