package top.hicancan.studev.me

import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.TextAction
import dev.linen.ui.topHairline
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import top.hicancan.studev.BuildConfig
import top.hicancan.studev.account.*
import top.hicancan.studev.app.*

internal class MenuItem(val note: String? = null, val detail: String? = null, val open: () -> Unit)

@Composable internal fun MenuRows(groups: List<List<Pair<String, String>>>, actions: Map<String, MenuItem>) {
    for (group in groups) {
        val links = group.mapNotNull { (id, label) -> actions[id]?.let { label to it } }
        if (links.isEmpty()) continue
        Column(Modifier.fillMaxWidth().topHairline(Ink.line).padding(vertical = 5.dp)) {
            for ((label, item) in links) {
                Row(Modifier.fillMaxWidth().clickable(onClick = item.open).heightIn(min = 48.dp).padding(vertical = 9.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Plain(label, 15.sp, weight = FontWeight.Medium)
                        item.note?.let { Plain(it, 13.sp, Ink.muted) }
                    }
                    item.detail?.let { Plain(it, 13.sp, Ink.muted, modifier = Modifier.widthIn(max = 125.dp)) }
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, Modifier.size(18.dp), tint = Ink.muted)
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
    KeyRow(null, name, note, chevron = true, onClick = account)
    MenuRows(Navigation.profile, buildMap {
        if (state.term != null && state.repository != null) put("schedule", MenuItem { open("schedule") })
        put("timetable", MenuItem(detail = settings.klass ?: "选择班级") { open("timetable") })
        put("appearance", MenuItem { open("appearance") })
        put("permissions", MenuItem { open("permissions") })
        put("widgets", MenuItem { open("widgets") })
        put("feedback", MenuItem { browser.openUri(collectionLink(BuildConfig.FORM_FEEDBACK, listOf("where" to "Android ${BuildConfig.VERSION_NAME} · 个人中心"))) })
        put("contribute", MenuItem { browser.openUri(collectionLink(BuildConfig.FORM_DATA)) })
        put("forms", MenuItem { browser.openUri("$PLATFORM_ORIGIN/forms/") })
        if (presence is AccountPresence.SignedIn) put("members", MenuItem { browser.openUri("$PLATFORM_ORIGIN/members/") })
        put("club", MenuItem { browser.openUri("$PLATFORM_ORIGIN/club/") })
        put("share", MenuItem {
            context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "$PLATFORM_ORIGIN/"), "分享 StuDev"))
        })
        put("updates", MenuItem(detail = if (state.appBehind) "新版 ${state.app?.versionName}" else null) { model.refresh() })
        put("about", MenuItem(detail = BuildConfig.VERSION_NAME) { open("about") })
    })
}

@Composable internal fun About(state: AcademicState) {
    val browser = LocalUriHandler.current
    Plain("App ${BuildConfig.VERSION_NAME} · 数据 ${state.repository?.release?.data_version ?: "尚未加载"}",
        13.sp, Ink.muted, modifier = Modifier.padding(vertical = 12.dp))
    MenuRows(Navigation.about, mapOf(
        "intro" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/about/") },
        "terms" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/terms/") },
        "privacy" to MenuItem { browser.openUri("$PLATFORM_ORIGIN/privacy/") }
    ))
    TextAction("App 备案号 ${BuildConfig.APP_FILING}", { browser.openUri("https://beian.miit.gov.cn/") }, muted = true)
}
