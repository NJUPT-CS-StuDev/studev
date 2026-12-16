package cn.studev.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import dev.linen.ui.LineIcon
import dev.linen.ui.Plain
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.linen.ui.Chevron
import dev.linen.ui.ErrorNotice
import dev.linen.ui.ProgressLine
import dev.linen.ui.Ink
import dev.linen.ui.Linen
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal const val ACCOUNT_MENU_TITLE = "个人中心"
val LocalMeAction = staticCompositionLocalOf<(() -> Unit)?> { null }

@Composable internal fun AccountAction(labelWidth: Dp? = null) {
    val openMe = LocalMeAction.current ?: return
    Surface(openMe, Modifier.heightIn(min = Linen.Size.target.dp).widthIn(min = Linen.Size.target.dp)
        .semantics { contentDescription = ACCOUNT_MENU_TITLE; role = Role.Button },
        shape = RoundedCornerShape(Linen.Radius.pill.dp), color = Ink.sunken) {
        MeAvatar(labelWidth)
    }
}

/** Content and account share one measured row; the name gives way before the page controls. */
@Composable fun CampusHeader(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    BoxWithConstraints(modifier.fillMaxWidth().heightIn(min = Tokens.Size.header.dp)) {
        val labelWidth = (maxWidth.value - Tokens.Size.headerContent - Tokens.Size.headerGap - Tokens.Size.accountBase).coerceAtMost(Tokens.Size.accountNameMax.toFloat())
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Size.headerGap.dp)) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), content = content)
            AccountAction(labelWidth.takeIf { it >= Tokens.Size.accountNameMin }?.dp)
        }
    }
}

/** Reserve a usable viewport for content even when controls grow taller than a split-screen window. */
@Composable internal fun CampusControls(content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val body = minOf(maxHeight * .55f, 168.dp)
        Column(Modifier.heightIn(max = maxHeight - body).verticalScroll(rememberScrollState()), content = content)
    }
}

@Composable internal fun StepAction(label: String, previous: Boolean, enabled: Boolean = true, action: () -> Unit) {
    Box(Modifier.size(Linen.Size.target.dp).clickable(enabled = enabled, role = Role.Button, onClick = action)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Box(if (previous) Modifier.rotate(180f) else Modifier) { Chevron(color = if (enabled) Ink.muted else Ink.faint) }
    }
}

/** Keep the account reachable while opening a campus entry or recovering its data. */
@Composable internal fun CampusStatus(opening: String, problem: String?, retry: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = Linen.Space.l.dp)) {
        Box(Modifier.align(Alignment.End)) { AccountAction() }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.Center) {
            if (problem == null) ProgressLine(opening) else ErrorNotice(problem, "重试", retry)
        }
    }
}

/** Compact inline search shares the product's navigation mark and keeps focus when cleared. */
@Composable internal fun SearchField(
    value: String, hint: String, modifier: Modifier = Modifier, onChange: (String) -> Unit,
) {
    val shape = RoundedCornerShape(Linen.Radius.pill.dp)
    var focused by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth().heightIn(min = Linen.Size.target.dp).clip(shape).background(Ink.sunken)
        .border(if (focused) 2.dp else 1.dp, if (focused) Ink.brand else Ink.line, shape)
        .padding(start = Linen.Space.m.dp, end = if (value.isEmpty()) Linen.Space.m.dp else 0.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
        LineIcon(Navigation.entries.getValue("search").icon)
        BasicTextField(value, onChange, Modifier.weight(1f).semantics { contentDescription = hint }.onFocusChanged { focused = it.isFocused },
            singleLine = true, textStyle = TextStyle(fontSize = Linen.Type.Body.size.sp, color = Ink.text), cursorBrush = SolidColor(Ink.brand),
            decorationBox = { inner ->
                if (value.isEmpty()) BoxWithConstraints {
                    val wide = maxWidth >= with(LocalDensity.current) { Linen.Type.Body.size.sp.toDp() } * hint.length
                    Plain(if (wide) hint else "搜索", Linen.Type.Body.size.sp, Ink.faint, maxLines = 1)
                }
                inner()
            })
        if (value.isNotEmpty()) IconButton({ onChange("") }, Modifier.size(Linen.Size.target.dp)) {
            Icon(Icons.Outlined.Close, "清空搜索", Modifier.size(18.dp), tint = Ink.muted)
        }
    }
}
