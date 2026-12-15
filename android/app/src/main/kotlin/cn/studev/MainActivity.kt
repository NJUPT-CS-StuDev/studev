package cn.studev

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import cn.studev.app.CampusModel
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import cn.studev.app.AppRequired
import cn.studev.app.CampusApp
import cn.studev.app.StuDevTheme
import cn.studev.account.AccountHost


class MainActivity : ComponentActivity() {
    private var place by mutableStateOf<String?>(null)
    override fun onCreate(savedInstanceState: Bundle?) {
        if (android.os.Build.VERSION.SDK_INT < 31) {
            val theme = cn.studev.me.CampusSettings(this).state.value.theme
            if (theme != "system") applyOverrideConfiguration(android.content.res.Configuration().apply {
                uiMode = if (theme == "dark") android.content.res.Configuration.UI_MODE_NIGHT_YES else android.content.res.Configuration.UI_MODE_NIGHT_NO
            })
        }
        // Keep the launching surface visible only until the actual campus window takes over.
        setTheme(R.style.Theme_StuDev)
        super.onCreate(savedInstanceState)
        if (android.os.Build.VERSION.SDK_INT >= 30) setTranslucent(false)
        val holder by viewModels<CampusModel>()
        val campus = holder
        enableEdgeToEdge()
        if (savedInstanceState == null) readLink(intent) else { place = savedInstanceState.getString("pendingPlace") }
        setContent { StuDevTheme {
            val required = campus.requiredUpdate.collectAsStateWithLifecycle().value
            if (required != null) AppRequired(required)
            else AccountHost(campusLink = place) { onAccount ->
                CampusApp(place, model = campus, onDeepLinkHandled = { place = null }, onAccount = onAccount)
            }
        } }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); readLink(intent) }
    override fun onSaveInstanceState(outState: Bundle) { outState.putString("pendingPlace", place); super.onSaveInstanceState(outState) }
    private fun readLink(intent: Intent) {
        val uri = intent.data ?: return
        if (uri.scheme == "https" && uri.host == android.net.Uri.parse(BuildConfig.SITE_ORIGIN).host) {
            place = uri.toString()
        }
    }
}
