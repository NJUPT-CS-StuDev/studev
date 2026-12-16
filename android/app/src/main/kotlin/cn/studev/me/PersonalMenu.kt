package cn.studev.me

import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.TextAction
import dev.linen.ui.LineIcon
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.runtime.key
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import cn.studev.BuildConfig
import cn.studev.account.*
import cn.studev.app.*

internal class MenuItem(val note: String? = null, val detail: String? = null, val checked: Boolean? = null, val label: String? = null, val open: () -> Unit)

@Composable internal fun MenuRows(groups: List<List<NavEntry>>, actions: Map<String, MenuItem?>) {
    for (group in groups) {
        val links = group.mapNotNull { entry -> actions[entry.id]?.let { entry to it } }
        if (links.isEmpty()) continue
        Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
            for ((entry, item) in links) key(entry.id) {
                val checked = item.checked
                val toggle = if (checked == null) Modifier else Modifier.toggleable(checked, role = Role.Switch) { item.open() }
                val end: (@Composable () -> Unit)? = if (checked == null && item.detail == null) null else ({
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        item.detail?.let { Plain(it, 13.sp, Ink.muted, modifier = Modifier.widthIn(max = 125.dp)) }
                        if (checked != null) Switch(checked, onCheckedChange = null)
                    }
                })
                Box(toggle) {
                    KeyRow(null, item.label ?: entry.label, item.note, chevron = checked == null,
                        leading = { LineIcon(entry.icon) }, trailing = end, onClick = item.open.takeIf { checked == null })
                }
            }
        }
    }
}

@Composable internal fun ProfileMenu(state: AcademicState, settings: PersonalSettings, model: CampusModel,
    open: (String) -> Unit, account: () -> Unit) {
    val context = LocalContext.current
    val browser = LocalUriHandler.current
    val presence = Accounts.get(context).presence.collectAsStateWithLifecycle().value
    val (name, note) = when (presence) {
        AccountPresence.Loading -> "正在读取账号…" to null
        AccountPresence.Unavailable -> "账号暂不可用" to "点此重新登录"
        AccountPresence.SignedOut -> "未登录" to "登录或注册"
        is AccountPresence.SignedIn -> presence.user.nickname to "账号与安全"
    }
    KeyRow(null, name, note, chevron = true, leading = { Box(Modifier.clearAndSetSemantics {}) { MeAvatar(null) } }, onClick = account)
    MenuRows(Navigation.profile, buildMap {
        if (state.term != null && state.repository != null) put("schedule", MenuItem(detail = settings.klass) { open("schedule") })
        put("appearance", MenuItem { open("appearance") })
        put("permissions", MenuItem { open("permissions") })
        put("widgets", MenuItem { open("widgets") })
        put("forms", MenuItem(note = cn.studev.design.OrderingCopy.forms) { browser.openUri("$PLATFORM_ORIGIN/forms/") })
        if (presence is AccountPresence.SignedIn) put("members", MenuItem { browser.openUri("$PLATFORM_ORIGIN/members/") })
        put("club", MenuItem { browser.openUri("$PLATFORM_ORIGIN/club/") })
        put("share", MenuItem {
            context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "$PLATFORM_ORIGIN/"), "分享 StuDev"))
        })
        put("updates", MenuItem { model.refresh() })
        put("about", MenuItem(detail = BuildConfig.VERSION_NAME) { open("about") })
    })
}

@Composable internal fun About(state: AcademicState) {
    val browser = LocalUriHandler.current
    Plain("App ${BuildConfig.VERSION_NAME} · 数据 ${state.repository?.release?.version ?: "尚未加载"}",
        13.sp, Ink.muted, modifier = Modifier.padding(vertical = 12.dp))
    MenuRows(Navigation.about, mapOf(
        "intro" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/about/") },
        "credits" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/terms/#world-credits") },
        "terms" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/terms/") },
        "privacy" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/privacy/") }
    ))
    TextAction("App 备案号 ${BuildConfig.APP_FILING}", { browser.openUri("https://beian.miit.gov.cn/") }, muted = true)
}
