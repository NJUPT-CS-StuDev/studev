package cn.studev.app

import cn.studev.design.OrderingCopy
import androidx.compose.ui.platform.LocalUriHandler
import cn.studev.design.WorldCopy
import dev.linen.ui.ActionButton
import dev.linen.ui.Chip
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.TextAction
import dev.linen.ui.topHairline
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.activity.compose.ReportDrawnWhen
import android.view.ViewTreeObserver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import cn.studev.account.LocalCampusVisible
import cn.studev.account.PLATFORM_ORIGIN
import cn.studev.data.CampusPackage
import cn.studev.location.CampusLocation
import cn.studev.map.MapScreen
import cn.studev.navigation.*
import cn.studev.search.SearchScreen
import cn.studev.world.CampusDay
import cn.studev.timetable.TimetableScreen
import cn.studev.world.CampusLine
import cn.studev.world.LineEvent
import cn.studev.world.Moment

@Composable internal fun CampusGlyph(entry: String, size: androidx.compose.ui.unit.Dp, tint: Color) {
    val glyph = remember(entry) {
        val path = when (entry) {
            "timetable" -> Tokens.Glyph.timetable
            "map" -> Tokens.Glyph.map
            "knowledge" -> Tokens.Glyph.knowledge
            "search" -> Tokens.Glyph.search
            "ai" -> Tokens.Glyph.ai
            "forms" -> Tokens.Glyph.forms
            "club" -> Tokens.Glyph.club
            "up" -> Tokens.Glyph.up
            "down" -> Tokens.Glyph.down
            "share" -> Tokens.Glyph.share
            else -> error("Unknown campus entry: $entry")
        }
        ImageVector.Builder(entry, 24.dp, 24.dp, 24f, 24f)
            .addPath(PathParser().parsePathString(path).toNodes(), stroke = SolidColor(Color.Black),
                strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
            .build()
    }
    Icon(glyph, null, Modifier.size(size), tint = tint)
}

/** The five campus entries share one shell. */
@Composable fun CampusApp(deepLink: String?, onDeepLinkHandled: () -> Unit, onAccount: () -> Unit, model: CampusModel) {
    val context = LocalContext.current
    LifecycleResumeEffect(model) {
        model.resume()
        onPauseOrDispose { model.pause() }
    }
    val state by model.state.collectAsStateWithLifecycle()
    val settings by model.settings.state.collectAsStateWithLifecycle()
    val primary by model.settings.navigation.collectAsStateWithLifecycle()
    val tabs = remember(primary) { primary.visible }
    val browser = LocalUriHandler.current
    val notice by model.notice.collectAsStateWithLifecycle()
    val account by model.presence.collectAsStateWithLifecycle()
    var initial by remember { mutableStateOf(deepLink) }
    val route = remember { Route().apply { initial?.let { open(it, PLATFORM_ORIGIN) } } }
    val personal = route.tab == "timetable" && route.whoType == "me" && LocalCampusVisible.current
    val ready = state.readyFor(settings) && settings.owner == account.owner
    // Draw the first personal timetable atomically. The first network request
    // immediately exposes the navigable shell. A refresh never takes it away.
    if (personal && state.readingLocal) {
        val view = LocalView.current
        DisposableEffect(view) {
            val gate = ViewTreeObserver.OnPreDrawListener { !model.state.value.readingLocal }
            view.viewTreeObserver.addOnPreDrawListener(gate)
            onDispose { view.viewTreeObserver.removeOnPreDrawListener(gate) }
        }
    }
    ReportDrawnWhen { !personal || ready || state.error != null }
    val snackbar = remember { SnackbarHostState() }
    val location = remember(context) { CampusLocation.get(context) }
    // A first fix enables walking estimates. Further position updates belong
    // to the map and navigation, not to the whole campus shell.
    val fixState = location.fix.collectAsStateWithLifecycle()
    val positioned by remember(fixState) { derivedStateOf { fixState.value != null } }
    val needPlaces = route.tab == "map" || positioned
    var campus by remember { mutableStateOf<CampusPackage?>(null) }
    var placeError by remember(state.repository) { mutableStateOf(false) }
    LaunchedEffect(state.repository, needPlaces, placeError) {
        val source = state.repository ?: return@LaunchedEffect
        if (needPlaces && !placeError && campus?.repository !== source) {
            try { campus = CampusPackage.load(context, source) }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { placeError = true }
        }
    }
    var now by remember { mutableStateOf(Moment.of(CampusDay.now())) }
    LaunchedEffect(Unit) { while (true) { now = Moment.of(CampusDay.now()); delay(30_000) } }
    val viewing = if (route.tab == "timetable") route.day ?: now.date else now.date
    LaunchedEffect(viewing, state.calendar) { model.showDate(viewing) }
    LaunchedEffect(notice) { notice?.let { snackbar.showSnackbar(it); model.clearNotice() } }
    LaunchedEffect(deepLink) {
        if (deepLink != null) {
            if (initial != deepLink) route.open(deepLink, PLATFORM_ORIGIN)
            initial = null
            onDeepLinkHandled()
        }
    }
    val runtime = remember(context) { NavigationRuntime.get(context) }
    val navigation by runtime.state.collectAsStateWithLifecycle()
    LaunchedEffect(navigation.active) { if (navigation.active) route.tab = "map" }
    val worldSelected = route.tab == "world" || route.tab == "map"
    val playing = LocalCampusVisible.current && route.tab == "world"
    if (playing) WorldImmersiveWindow()
    var gameOpened by remember { mutableStateOf(false) }
    if (playing) SideEffect { gameOpened = true }
    var mapOpened by remember { mutableStateOf(false) }
    if (route.tab == "map") mapOpened = true
    var open by remember(account.owner, settings.klass, state.repository) { mutableStateOf<Pair<LineEvent, CampusLine>?>(null) }
    var me by remember(account.owner) { mutableStateOf(false) }
    val walk: suspend (String) -> cn.studev.navigation.WalkEstimate? = walk@{ target ->
        val fix = location.fix.value ?: return@walk null
        val places = campus?.byId ?: return@walk null
        val place = places[target] ?: return@walk null
        runCatching { runtime.walk(Endpoint.Position(fix.position), place) }.getOrNull()
    }
    BackHandler(enabled = route.tab != "timetable" || route.whoType != "me" || route.preview != null) {
        when {
            route.tab == "world" -> route.tab = "map"
            route.tab != "timetable" -> route.tab = "timetable"
            route.preview != null -> route.preview = null
            else -> route.myTimetable()
        }
    }
    CompositionLocalProvider(LocalMeAction provides { me = true }) {
    val views = key(account.owner) { rememberSaveableStateHolder() }
    Scaffold(containerColor = Ink.paper,
        contentWindowInsets = if (playing) WindowInsets(0, 0, 0, 0) else ScaffoldDefaults.contentWindowInsets,
        snackbarHost = { SnackbarHost(snackbar) }, bottomBar = {
        if (!playing && !navigation.active && (tabs.size > 1 || route.tab != "timetable")) Column(Modifier.fillMaxWidth().background(Ink.paper)) {
            Row(Modifier.fillMaxWidth().background(Ink.paper).topHairline(Ink.line).navigationBarsPadding().height(50.dp).selectableGroup()) {
            tabs.forEach { (key, label) ->
                val on = if (key == "map") worldSelected else route.tab == key
                val color = if (on) Ink.brand else Ink.muted
                Column(Modifier.weight(if (key == "club") 1.3f else 1f).fillMaxHeight().selectable(on, role = Role.Tab) {
                    if (key == "club" || key == "forms") browser.openUri("$PLATFORM_ORIGIN/$key/") else route.tab = key
                }.testTag("tab-$key"),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
                    CampusGlyph(key, 20.dp, color)
                    Plain(if (key == "club") OrderingCopy.center else label, 12.sp, color, if (on) FontWeight.SemiBold else FontWeight.Medium)
                }
            }
            }
        }
    }) { padding ->
        // The bar below counts as room already given: a keyboard rising over it lifts the page only by what it covers beyond.
        Box(Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding()).consumeWindowInsets(PaddingValues(bottom = padding.calculateBottomPadding()))) {
            // The native map keeps its surface while another entry is on top of it.
            if (mapOpened) Box(if (route.tab == "world") Modifier.fillMaxSize().clearAndSetSemantics { } else Modifier.fillMaxSize()) {
                if (campus == null && route.tab == "map") {
                    Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                        Plain(state.error ?: if (placeError) "暂时打不开校园地图" else "正在打开校园地图…", 15.sp, Ink.muted)
                        if (placeError || state.error != null) TextAction("重试", {
                            if (state.error != null) model.load() else placeError = false
                        })
                    }
                }
                campus?.let { loaded -> key(loaded.repository.release.map_base) { MapScreen(route, state, settings, loaded, now, runtime, onPick = { route.tab = "map" }, onHinted = { model.settings.update { it.copy(ballHinted = true) } }) } }
            }
            // Keep the retained WebView full size. The embedded page reserves
            // its top-left corner for this native action.
            if (gameOpened || playing) Box(Modifier.fillMaxSize().testTag("world-game-viewport")) {
                WorldGame(active = playing)
            }
            if (playing) Chip(WorldCopy.map, { route.tab = "map" },
                Modifier.align(Alignment.TopStart).displayCutoutPadding().padding(start = 8.dp, top = 6.dp)
                    .widthIn(max = 88.dp).heightIn(min = 48.dp).testTag("world-game-to-map"))
            when (route.tab) {
                "timetable" -> views.SaveableStateProvider("timetable") {
                    Surface(Modifier.fillMaxSize(), color = Ink.paper) { TimetableScreen(route, model, state, settings, ready, now, walk, onAccount) { event, line -> open = event to line } }
                }
                "knowledge" -> views.SaveableStateProvider("knowledge") {
                    Surface(Modifier.fillMaxSize(), color = Ink.paper) { cn.studev.knowledge.KnowledgeScreen(route, state, settings) }
                }
                "search" -> Surface(Modifier.fillMaxSize(), color = Ink.paper) { SearchScreen(route, state, model) }
                "ai" -> Surface(Modifier.fillMaxSize(), color = Ink.paper) { cn.studev.ai.AiScreen(model, route) }
            }
        }
    }
    }
    open?.let { (event, line) -> EventSheet(event, line, route.whoType == "me" && !line.reference, route, model, settings, state, now, onOpen = { open = it to line }) { open = null } }
    if (me) MeSheet(state, settings, model, now, route, onAccount = onAccount) { me = false }
    model.update.collectAsStateWithLifecycle().value?.let { news -> UpdateDialog(news, model::closeUpdate) }
}

/** A check for updates answers here, above every sheet and tab, so the answer is seen where it was asked. */
@Composable private fun UpdateDialog(news: UpdateNews, onClose: () -> Unit) {
    val found = news as? UpdateNews.Found
    androidx.compose.material3.AlertDialog(onDismissRequest = onClose, containerColor = Ink.paper,
        title = { androidx.compose.material3.Text(found?.title ?: "正在检查更新") },
        text = {
            if (found == null) Row(verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = Ink.brand)
                Plain("正在检查更新…", 14.sp, Ink.muted, modifier = Modifier.padding(start = 12.dp))
            } else Plain(found.detail, 14.sp, Ink.muted, lineHeight = 21.sp)
        },
        confirmButton = { if (found != null) TextAction("好", onClose) },
        dismissButton = { if (found == null) TextAction("取消", onClose, muted = true) })
}

@Composable internal fun AppRequired(app: AppRelease) {
    val context = LocalContext.current
    Surface(Modifier.fillMaxSize(), color = Ink.paper) {
        Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center) {
            Plain("请更新到 ${app.versionName}", 24.sp, weight = FontWeight.SemiBold)
            Plain("新版本已发布，下载并安装后即可继续使用 StuDev。", 15.sp, Ink.muted, modifier = Modifier.padding(top = 10.dp, bottom = 24.dp))
            ActionButton("下载 ${app.versionName}", go = true, modifier = Modifier.fillMaxWidth()) { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$PLATFORM_ORIGIN/download/"))) }
        }
    }
}
