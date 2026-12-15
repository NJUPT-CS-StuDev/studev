package top.hicancan.studev.account

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag

internal val LocalCampusVisible = compositionLocalOf { true }

@Composable fun AccountHost(campusLink: String?, content: @Composable (onAccount: () -> Unit) -> Unit) {
    val context = LocalContext.current
    val client = remember { Accounts.get(context) }
    val path = campusLink?.let { android.net.Uri.parse(it).path?.trimEnd('/') }
    val accountLink = path == "/account" || path == "/login"
    var open by rememberSaveable { mutableStateOf(accountLink) }
    LaunchedEffect(client) { runCatching { if (client.current() != null) client.state() } }
    LaunchedEffect(campusLink) {
        if (accountLink) open = true
    }
    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalCampusVisible provides !open) { content { open = true } }
        if (open) Surface(Modifier.fillMaxSize().testTag("account-host")) {
            BackHandler { open = false }
            AccountScreen(client, onBack = { open = false })
        }
    }
}
