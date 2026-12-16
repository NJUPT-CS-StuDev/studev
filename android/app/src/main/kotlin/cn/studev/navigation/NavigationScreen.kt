package cn.studev.navigation

import dev.linen.ui.Chip
import dev.linen.ui.Choice
import dev.linen.ui.PlainSheet
import dev.linen.ui.ChoiceOption
import dev.linen.ui.CommandMenu
import dev.linen.ui.MenuCommand
import dev.linen.ui.ConfirmDialog
import dev.linen.ui.ToggleRow
import dev.linen.ui.ProgressLine

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import dev.linen.ui.ActionButton
import dev.linen.ui.TextAction
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.VolumeOff
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cn.studev.BuildConfig
import cn.studev.map.CampusMapController
import cn.studev.map.Routing
import cn.studev.data.Place
import cn.studev.world.CampusDay
import java.time.format.DateTimeFormatter

/** Distinct silhouettes for all wayfind modifiers, stairs and arrival; no font arrows. */
@Composable
internal fun ManeuverIcon(kind: String, modifier: String, size: Int = 40) {
    val ink = LocalContentColor.current
    val description = maneuverLabel(kind, modifier)
    Canvas(Modifier.size(size.dp).semantics { contentDescription = description }) {
        val scale = this.size.width / 40
        fun path(vararg points: Pair<Float, Float>) = Path().apply {
            points.forEachIndexed { i, p -> if (i == 0) moveTo(p.first * scale, p.second * scale) else lineTo(p.first * scale, p.second * scale) }
        }
        fun line(vararg points: Pair<Float, Float>) = drawPath(path(*points), ink,
            style = Stroke(4 * scale, cap = StrokeCap.Round, join = StrokeJoin.Round))
        when (kind) {
            "stairs" -> { line(5f to 34f, 5f to 26f, 15f to 26f, 15f to 18f, 25f to 18f, 25f to 10f, 35f to 10f) }
            "arrive" -> {
                line(10f to 35f, 10f to 6f)
                drawPath(path(10f to 6f, 32f to 6f, 27f to 14f, 32f to 22f, 10f to 22f).apply { close() }, ink)
            }
            else -> {
                val left = modifier.contains("left")
                fun x(v: Float) = if (left) 40 - v else v
                when {
                    modifier.startsWith("sharp") -> {
                        line(x(13f) to 35f, x(13f) to 16f, x(19f) to 10f, x(30f) to 23f)
                        line(x(20f) to 23f, x(30f) to 23f, x(30f) to 13f)
                    }
                    modifier.startsWith("slight") -> {
                        line(x(15f) to 35f, x(15f) to 23f, x(31f) to 7f)
                        line(x(19f) to 7f, x(31f) to 7f, x(31f) to 19f)
                    }
                    modifier == "left" || modifier == "right" -> {
                        line(x(13f) to 35f, x(13f) to 14f, x(33f) to 14f)
                        line(x(25f) to 6f, x(33f) to 14f, x(25f) to 22f)
                    }
                    else -> { line(20f to 35f, 20f to 6f); line(9f to 17f, 20f to 6f, 31f to 17f) }
                }
            }
        }
    }
}

@Composable
internal fun NavigationScreen(state: PlannerState, runtime: NavigationRuntime, controller: CampusMapController,
                              locationGranted: Boolean, requestLocation: () -> Unit, pick: (Boolean) -> Unit,
                              places: Map<String, Place>, viewFloor: (Place) -> Unit) {
    val roomArrival = state.route?.maneuvers?.lastOrNull()?.room == true
    val indoor = state.destination?.takeIf { !roomArrival && Routing.inBuilding(it, places) }
    val entrance = indoor?.let { Routing.name(Routing.building(it, places), places) + "入口" }
    var steps by rememberSaveable(state.origin?.id, state.destination?.id, state.mode) { mutableStateOf(false) }
    var exit by remember { mutableStateOf(false) }
    var pendingSimulation by remember { mutableStateOf(false) }
    var pendingSpeed by remember { mutableDoubleStateOf(1.0) }
    val density = LocalDensity.current.density
    val windowHeight = LocalWindowInfo.current.containerSize.height
    var now by remember { mutableLongStateOf(android.os.SystemClock.elapsedRealtime()) }
    LaunchedEffect(state.active) {
        while (state.active) { now = android.os.SystemClock.elapsedRealtime(); kotlinx.coroutines.delay(1000) }
    }
    val notification = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        runtime.start(pendingSimulation, pendingSpeed)
        if (!allowed) runtime.notice("通知未获允许，锁屏时可返回应用查看导航。")
    }
    fun start(simulate: Boolean = false, speed: Double = 1.0) {
        if (!locationGranted) { requestLocation(); return }
        pendingSimulation = simulate; pendingSpeed = speed
        if (Build.VERSION.SDK_INT >= 33) notification.launch(Manifest.permission.POST_NOTIFICATIONS)
        else runtime.start(simulate, speed)
    }
    BackHandler { if (steps) steps = false else if (state.active) exit = true else runtime.stop(close = true) }
    if (exit) ConfirmDialog("退出导航？", "位置跟随与语音指引将停止。", "退出导航", "继续导航",
        onCancel = { exit = false }) { exit = false; runtime.stop() }

    Box(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 12.dp, vertical = 8.dp)) {
        if (state.active) {
            val banner = state.trip.banner
            Surface(Modifier.align(Alignment.TopCenter).fillMaxWidth().testTag("navigation-banner"),
                shape = RoundedCornerShape(10.dp), shadowElevation = 1.dp,
                color = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                        ManeuverIcon(banner?.maneuver?.type ?: "continue", banner?.maneuver?.modifier ?: "ahead", 56)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(banner?.let { metres(it.distance_m) } ?: "正在定位", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                            Text(banner?.maneuver?.instruction?.let(::visibleRouteText) ?: "沿路线继续走", style = MaterialTheme.typography.titleMedium)
                        }
                    }
                    val route = state.route
                    val following = route?.maneuvers?.firstOrNull { it.offset_m > (banner?.maneuver?.offset_m ?: Double.MAX_VALUE) + .1 }
                    if (banner != null && banner.distance_m <= 60 && following != null && following.offset_m - banner.maneuver.offset_m <= 60) {
                        HorizontalDivider(color = LocalContentColor.current.copy(alpha = .25f))
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            ManeuverIcon(following.type, following.modifier, 22)
                            Text("随后 ${visibleRouteText(following.instruction)}", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    val folded = banner?.maneuver?.following_actions?.firstOrNull()
                    if (banner != null && banner.distance_m <= 60 && folded != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        ManeuverIcon(folded.kind, folded.modifier, 22)
                        Text("随后${actionLabel(folded)}", style = MaterialTheme.typography.bodyMedium)
                    }
                    if (!state.simulating) {
                        val quality = when {
                            state.fix == null || now - state.fix.timestamp > 15_000 -> "定位信号较弱，正在等待更新"
                            state.fix.accuracy > 50 -> "定位精度较低，请结合周围环境前行"
                            else -> null
                        }
                        quality?.let { Text(it, style = MaterialTheme.typography.labelMedium) }
                    }
                    if (state.notice == "重新规划路线") Text("重新规划路线", Modifier.testTag("navigation-notice"), style = MaterialTheme.typography.labelLarge)
                }
            }
            Column(Modifier.align(Alignment.BottomEnd).padding(bottom = 160.dp), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.End) {
                if (BuildConfig.DEBUG && state.simulating) CommandMenu("模拟选项", listOf(
                    MenuCommand("暂停 / 继续模拟") { runtime.debugCommand("pause") },
                    MenuCommand("模拟偏航") { runtime.debugCommand("detour") },
                    MenuCommand("模拟到达") { runtime.debugCommand("arrive") },
                ))
                FilledTonalIconButton(onClick = runtime::mute, Modifier.size(48.dp)) {
                    Icon(if (state.muted) Icons.AutoMirrored.Outlined.VolumeOff else Icons.AutoMirrored.Outlined.VolumeUp, if (state.muted) "开启语音" else "静音")
                }
                if (!controller.navigationFollowing) Chip("回到当前位置", { controller.navigationFollowing = true }) {
                    Icon(Icons.Outlined.MyLocation, null)
                }
            }
            Surface(Modifier.align(Alignment.BottomCenter).fillMaxWidth(), shape = RoundedCornerShape(10.dp), shadowElevation = 1.dp) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val update = state.trip.update
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(Routing.duration(update?.eta_s ?: state.route!!.duration_s), style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.onSurface)
                            val eta = CampusDay.now().toLocalTime().plusSeconds((update?.eta_s ?: state.route!!.duration_s).toLong()).format(DateTimeFormatter.ofPattern("HH:mm"))
                            Text("${metres(update?.distance_remaining_m ?: state.route!!.distance_m)} · $eta 到达", style = MaterialTheme.typography.bodyMedium)
                        }
                        ActionButton("退出") { runtime.stop() }
                    }
                    if (state.simulating) Text("模拟导航 · ${if (state.mode == "bike") "骑行" else "步行"}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        } else if (state.trip.phase == TripPhase.Arrived) {
            Surface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().testTag("arrival-card"), shape = RoundedCornerShape(10.dp), shadowElevation = 1.dp) {
                Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text("已到达 ${entrance ?: state.destinationName}", style = MaterialTheme.typography.headlineMedium)
                    Text(state.route?.maneuvers?.lastOrNull()?.instruction?.let(::visibleRouteText) ?: "已到达目的地附近")
                    indoor?.let { Text(Routing.inside(it, places), style = MaterialTheme.typography.titleMedium); TextAction("查看楼层", { viewFloor(it) }) }
                    ActionButton("完成", go = true, modifier = Modifier.fillMaxWidth()) { runtime.stop(close = true) }
                }
            }
        } else {
            Surface(Modifier.align(Alignment.TopCenter).fillMaxWidth().onGloballyPositioned {
                controller.plannerTopEdge = it.boundsInRoot().bottom
                if (BuildConfig.DEBUG) controller.plannerWindowHeight = windowHeight
            }, shape = RoundedCornerShape(10.dp), shadowElevation = 1.dp) {
                Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { runtime.stop(close = true) }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "关闭路线规划") }
                        Column(Modifier.weight(1f)) {
                            EndpointField(state.originName, "起点", true) { pick(true) }
                            HorizontalDivider(Modifier.padding(start = 22.dp), color = MaterialTheme.colorScheme.outlineVariant)
                            EndpointField(state.destinationName, "终点", false) { pick(false) }
                        }
                        IconButton(onClick = runtime::swap) { Icon(Icons.Outlined.SwapVert, "交换起终点") }
                    }
                    if (state.positionOnly?.canWalk != false) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Choice("出行方式", listOf(ChoiceOption("walk", "步行"), ChoiceOption("bike", "骑行")),
                            state.mode, Modifier.weight(1f), onSelect = { runtime.mode(it) })
                        if (BuildConfig.DEBUG && state.positionOnly == null) {
                            val pending = "请先规划路线".takeIf { state.route == null }
                            CommandMenu("模拟选项", listOf(
                                MenuCommand("模拟走一遍", disabledReason = pending) { start(true) },
                                MenuCommand("模拟走一遍 · 20 倍速", disabledReason = pending) { start(true, 20.0) },
                                MenuCommand("导出路线供 adb 回放", disabledReason = pending) { runtime.exportRoute() },
                            ))
                        }
                    }
                    if (state.mode == "walk" && state.positionOnly == null) ToggleRow("避开楼梯", state.avoidSteps, Modifier.padding(horizontal = 14.dp)) {
                        runtime.avoidSteps(it)
                    }
                }
            }
            Surface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().testTag("route-planner").onGloballyPositioned {
                controller.plannerBottomEdge = it.boundsInRoot().top
            }, shape = RoundedCornerShape(10.dp), shadowElevation = 1.dp) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    when {
                        state.positionOnly != null -> {
                            val local = state.positionOnly
                            val destination = requireNotNull(state.destination)
                            if (state.origin?.id == destination.id) {
                                Text(Routing.SAME_PLACE, style = MaterialTheme.typography.titleLarge)
                                Text(Routing.location(destination, places))
                            } else {
                                Text("同在${local.building}", style = MaterialTheme.typography.titleLarge)
                                local.steps.forEach { Text(it) }
                            }
                            if (local.building != null) {
                                ActionButton("查看楼层", go = true, modifier = Modifier.fillMaxWidth()) { viewFloor(destination) }
                            }
                        }
                        state.busy -> ProgressLine("正在规划路线", Modifier.padding(16.dp))
                        state.error != null -> {
                            Text(state.error, style = MaterialTheme.typography.bodyLarge)
                            Row {
                                TextAction(if (state.destinationIsMyPosition) "选择终点" else "选择起点", { pick(!state.destinationIsMyPosition) })
                                TextAction(if (!locationGranted) "开启定位" else "重试", { if (!locationGranted) requestLocation() else runtime.plan() }, refresh = locationGranted)
                            }
                        }
                        state.route != null -> {
                            if (indoor != null) { Text("先到$entrance", style = MaterialTheme.typography.titleMedium); Text(Routing.inside(indoor, places)); TextAction("查看楼层", { viewFloor(indoor) }) }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(if (state.routes.size > 1) "${state.routes.size} 条可选路线" else "推荐路线", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                                TextAction("路线详情", { steps = true })
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                state.routes.forEachIndexed { index, route ->
                                    val selected = index == state.selected
                                    Surface(onClick = { runtime.choose(index) }, Modifier.weight(1f).testTag("route-card:$index"),
                                        shape = RoundedCornerShape(8.dp), color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerLow,
                                        border = null) {
                                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Text(Routing.duration(route.duration_s), style = MaterialTheme.typography.titleMedium, color = if (selected) MaterialTheme.colorScheme.primary else LocalContentColor.current)
                                            Text(metres(route.distance_m), style = MaterialTheme.typography.bodyMedium)
                                            Text("经${visibleRouteText(route.via)}", maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                        }
                                    }
                                }
                            }
                            ActionButton("开始导航", go = true, modifier = Modifier.fillMaxWidth()) { start() }
                        }
                    }
                }
            }
        }
        state.notice?.let { notice ->
            if (notice != "重新规划路线") Surface(Modifier.align(Alignment.Center).padding(24.dp).testTag("navigation-notice"), shape = RoundedCornerShape(16.dp), shadowElevation = 4.dp,
                color = MaterialTheme.colorScheme.inverseSurface, contentColor = MaterialTheme.colorScheme.inverseOnSurface) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(notice, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    IconButton(onClick = { runtime.notice(null) }) { Icon(Icons.Outlined.Close, "关闭提示") }
                }
            }
            LaunchedEffect(notice) { if (notice == "重新规划路线") { kotlinx.coroutines.delay(3500); if (runtime.state.value.notice == notice) runtime.notice(null) } }
        }
    }
    if (steps) state.route?.let { RouteDetails(it, state.originName, state.destinationName) { steps = false } }
}

@Composable internal fun RouteDetails(stepRoute: CampusRoute, origin: String, destination: String, close: () -> Unit) {
    // Size against the Activity window, not the sheet's inset-adjusted constraints.
    // Fractional content height otherwise feeds its changing anchor back into top insets.
    val detailsHeight = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height.toDp() * .90f }
    PlainSheet("", close) {
        Column(Modifier.fillMaxWidth().height(detailsHeight).testTag("route-steps")) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("路线详情", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = close) { Icon(Icons.Outlined.Close, "关闭路线详情") }
            }
            LazyColumn(Modifier.weight(1f).testTag("route-steps-list")) {
                item {
                    Text("$origin → $destination", style = MaterialTheme.typography.titleMedium)
                    Text("${Routing.duration(stepRoute.duration_s)} · ${metres(stepRoute.distance_m)} · ${if (stepRoute.mode == "bike") "骑行" else "步行"}", Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                itemsIndexed(stepRoute.maneuvers) { index, maneuver ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                        Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primaryContainer) { Box(Modifier.padding(10.dp)) { ManeuverIcon(maneuver.type, maneuver.modifier, 28) } }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(visibleRouteText(maneuver.instruction), style = MaterialTheme.typography.bodyLarge)
                            if (index < stepRoute.maneuvers.lastIndex) Text(metres(maneuver.distance_to_next_m), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (index < stepRoute.maneuvers.lastIndex) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

private fun actionLabel(action: ManeuverAction) = maneuverLabel(action.kind, action.modifier) + (action.way_name?.let { "进入$it" } ?: "")

@Composable
private fun EndpointField(value: String, label: String, origin: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(onClick = onClick).testTag(if (origin) "route-origin" else "route-destination"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(Modifier.size(8.dp), shape = CircleShape, color = if (origin) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error) { }
        Text(value, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
