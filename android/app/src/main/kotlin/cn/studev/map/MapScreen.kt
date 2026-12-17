package cn.studev.map

import cn.studev.design.WorldCopy
import dev.linen.ui.StepAction
import dev.linen.ui.RowWithEnd
import dev.linen.ui.PageControls
import dev.linen.ui.ActionButton
import dev.linen.ui.Choice
import dev.linen.ui.Field
import dev.linen.ui.ChoiceOption
import dev.linen.ui.Ink
import dev.linen.ui.KeyRow
import dev.linen.ui.Plain
import dev.linen.ui.PlainSheet
import dev.linen.ui.topHairline
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import dev.linen.ui.LineIcon
import dev.linen.ui.Linen
import dev.linen.ui.TextAction
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.linen.ui.Chevron
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.linen.ui.ProgressLine
import cn.studev.data.TwinFiles
import cn.studev.BuildConfig
import cn.studev.app.*
import cn.studev.app.AcademicState
import cn.studev.data.*
import cn.studev.location.*
import cn.studev.me.PersonalSettings
import cn.studev.navigation.*
import cn.studev.app.marks
import cn.studev.world.*
import java.time.DayOfWeek
import kotlin.math.*

private const val RULER_START = 7 * 60
private const val RULER_END = 22 * 60

private data class ScenePackage(val repository: AcademicRepository, val files: TwinFiles)
private class Placed(val key: String, val text: String, val count: Int?, val x: Int, val y: Int, val kind: String, val tap: (() -> Unit)?)

/** A photo of a place, sent with where it is, as photoLink in web/campus/map/MapApp.tsx. */
private fun photoLink(place: Place, name: String, within: Place? = null): String {
    val centre = place.centre ?: within?.centre
    val fill = listOfNotNull("place" to "$name · ${place.id}", centre?.let { "position" to "%.6f,%.6f".format(java.util.Locale.ROOT, it[1], it[0]) })
    return collectionLink(BuildConfig.FORM_PLACE, fill)
}

/** Let labels set the row height before stretching the divider, leaving the map available for gestures. */
@Composable internal fun PlaceSearchBar(modifier: Modifier, choose: () -> Unit, search: () -> Unit) {
    val shape = RoundedCornerShape(Linen.Radius.tile.dp)
    val name = "搜地点或教室"
    BoxWithConstraints(modifier.fillMaxWidth().clip(shape).background(Ink.paper).border(1.dp, Ink.line, shape)) {
        val compact = maxWidth < with(LocalDensity.current) { (13.sp.toDp() * 2 + 14.sp.toDp() * name.length) } + 52.dp
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.widthIn(min = Linen.Size.target.dp).heightIn(min = Linen.Size.target.dp)
                .clickable(role = Role.Button, onClick = choose).padding(horizontal = Linen.Space.s.dp),
                contentAlignment = Alignment.Center) { Plain("仙林", 13.sp, weight = FontWeight.SemiBold) }
            Box(Modifier.fillMaxHeight().width(1.dp).background(Ink.line))
            Box(Modifier.weight(1f).heightIn(min = Linen.Size.target.dp)
                .clickable(role = Role.Button, onClick = search).semantics { contentDescription = name }
                .padding(horizontal = Linen.Space.s.dp), contentAlignment = Alignment.CenterStart) {
                Plain(if (compact) "搜索" else name, 14.sp, Ink.muted)
            }
        }
    }
}

/** Pick a moment, unfold campus, building, floor and room. */
@Composable fun MapScreen(route: Route, state: AcademicState, settings: PersonalSettings, campus: CampusPackage, now: Moment, runtime: NavigationRuntime, onPick: () -> Unit, onHinted: () -> Unit) {
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val dark = isSystemInDarkTheme()
    val navigation by runtime.state.collectAsStateWithLifecycle()
    var failed by remember(campus.repository) { mutableStateOf(false) }
    if (failed) {
        CampusStatus("正在打开校园地图…", "暂时打不开校园地图") { failed = false }
        return
    }
    fun fail(cause: Throwable) {
        if (cause is kotlinx.coroutines.CancellationException) throw cause
        android.util.Log.e("CampusMap", "Could not open the campus map", cause)
        failed = true
    }
    val controller = remember(campus.repository.release.map_base) { CampusMapController() }
    val model by produceState<CampusModel?>(null, campus.repository.release.map_base) {
        try {
            value = campus.repository.read<CampusModel>("space/仙林/model.json")
        } catch (error: Exception) { fail(error) }
    }
    var scene by remember(controller) { mutableStateOf<Scene?>(null) }
    val files by produceState<ScenePackage?>(null, campus.repository) {
        try { value = ScenePackage(campus.repository, campus.repository.twinFiles()) }
        catch (error: Exception) { fail(error) }
    }
    var snap by remember { mutableIntStateOf(0) }
    var closed by remember { mutableStateOf(false) }
    LaunchedEffect(route.place) { if (route.place != null) closed = false }
    var dragPeek by remember { mutableStateOf<Float?>(null) }
    var picker by remember { mutableStateOf<Boolean?>(null) }
    var viewsOpen by remember { mutableStateOf(false) }
    var campusOpen by remember { mutableStateOf(false) }
    var turning by remember { mutableStateOf(false) }
    // Once per phone, when the map first shows: the ball turns the map a little and back, and says what it does.
    var hinting by remember { mutableStateOf(false) }
    LaunchedEffect(scene) {
        val ready = scene ?: return@LaunchedEffect
        if (settings.ballHinted) return@LaunchedEffect
        onHinted()
        kotlinx.coroutines.delay(900); hinting = true; ready.nudge(14.0, 650)
        kotlinx.coroutines.delay(700); ready.nudge(-14.0, 650)
        kotlinx.coroutines.delay(3600); hinting = false
    }
    var status by remember { mutableStateOf(LocationStatus.Waiting) }
    // Campus activities marked on this phone or received in a link; a long press starts one, a pin opens one.
    var events by remember { mutableStateOf(CampusEvents.load(context)) }
    fun keep(list: List<CampusEvent>) { events = list; CampusEvents.save(context, list) }
    var draft by remember { mutableStateOf<MapPoint?>(null) }
    var openEvent by remember { mutableStateOf<CampusEvent?>(null) }
    val (access, requestLocation) = rememberLocationPermission { }
    val moment = route.moment?.let { Moment(it.first, it.second) } ?: now
    val source = remember(files, campus.repository) {
        files?.takeIf { it.repository === campus.repository }?.let {
            val at = opening(campus)
            SurfaceSource(it.files, it.repository, MapPose(listOf(at.longitude,at.latitude)),
                Sun.at(moment.date,moment.min,at.longitude,at.latitude))
        }
    }
    LaunchedEffect(controller.surface, model) {
        scene = model?.takeIf { controller.surface != null }?.let { Scene(controller,it) }
    }
    DisposableEffect(scene) { val sceneAtStart = scene; onDispose { sceneAtStart?.destroy() } }
    val rooms = state.rooms
    val reader = remember(state.periods) { if (state.periods.isEmpty()) null else RoomReader(state.periods) }
    val schedule = rememberRoomSchedule(moment.date, state.repository.takeIf { rooms != null })
    val day = schedule.day
    val classrooms = remember(rooms) { rooms?.rooms.orEmpty().filter { Names.placed(it.id) && RoomReader.classroom(it) } }
    val teachingRooms = remember(classrooms) { classrooms.mapTo(HashSet()) { it.id } }
    val roomById = remember(rooms) { rooms?.rooms.orEmpty().associateBy { it.id } }
    val freeBy = remember(day, moment.min, classrooms, reader) {
        val out = mutableMapOf<String, Pair<Int, Int>>()
        for (room in classrooms) {
            val key = "${room.campus}/${room.building}"
            val (free, total) = out[key] ?: (0 to 0)
            out[key] = (free + if (day != null && reader?.at(day, room.id, moment.min)?.busy == false) 1 else 0) to (total + 1)
        }
        out as Map<String, Pair<Int, Int>>
    }
    val selected = route.place?.let(campus.byId::get)
    fun buildingOf(place: Place?): Place? { var current = place; while (current != null && current.kind != "building") current = current.parent?.let(campus.byId::get); return current }
    val openBuilding = buildingOf(selected)
    val picked = selected?.takeIf { it.kind == "room" }
    val buildingId = openBuilding?.id
    val floors = remember(scene, buildingId) { if (buildingId != null) scene?.floorsOf(buildingId).orEmpty() else emptyList() }
    val inBuilding = remember(classrooms, buildingId) { classrooms.filter { "${it.campus}/${it.building}" == buildingId } }
    val bestFloor = floors.maxByOrNull { level -> inBuilding.count { it.floor.toIntOrNull() == level && day != null && reader?.at(day, it.id, moment.min)?.busy == false } }
    val floor = selected?.let(Routing::floor)?.toIntOrNull()?.takeIf { it in floors } ?: route.floor?.takeIf { it in floors } ?: bestFloor
    val paints = remember(scene, buildingId, floor, day, moment.min, picked?.id) {
        val active = scene
        if (active == null || buildingId == null || floor == null) emptyList() else active.roomsOf(buildingId, floor).map { row ->
            val place = campus.byId[row.id]
            RoomPaint(row.id, if (row.id == picked?.id) "picked" else if (row.id in teachingRooms && day != null) reader!!.at(day, row.id, moment.min).tier else "other",
                place?.title ?: place?.names?.firstOrNull() ?: row.id.substringAfterLast('-'), place?.title != null)
        }
    }
    LaunchedEffect(scene, moment, settings.theme) { scene?.moment(moment, settings.theme) }
    LaunchedEffect(scene, day, moment.min, classrooms, reader) {
        val free = if (day == null || reader == null) emptyList() else classrooms
            .filter { reader.at(day!!, it.id, moment.min).busy == false }.map { it.id }
        scene?.lights(free)
    }
    val screenDp = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp
    val peek = when {
        picked != null -> 320f
        selected != null -> if (buildingId != null && floors.isNotEmpty()) 222f else 245f
        else -> 190f
    }.coerceAtMost((screenDp * .36f).coerceAtLeast(118f))
    val padding = intArrayOf((28 * density).toInt(), (70 * density).toInt(), (64 * density).toInt(), ((peek + 28) * density).toInt())
    var entered by remember(scene) { mutableStateOf<String?>(null) }
    val request = route.mapRequest
    LaunchedEffect(request) {
        val address = request ?: return@LaunchedEffect
        if (!route.takeMapRequest(address)) return@LaunchedEffect
        if (runtime.state.value.guiding) return@LaunchedEffect
        picker = null; viewsOpen = false; campusOpen = false; openEvent = null
        closed = false; snap = 0; dragPeek = null
        entered = null
        controller.stopFollow()
        val target = address.nav?.let(campus.byId::get)
        if (target == null) {
            runtime.dismissPreview()
        } else {
            val source = address.from?.let(campus.byId::get)
            runtime.open(target, source, address.from != null && source == null, address.mode)
            if (address.from == null && !access.granted) requestLocation()
        }
    }
    val navigatedFloor = navigation.trip.update?.takeUnless { it.off_route }?.let { progress ->
        navigation.route?.floorAt(progress.distance_travelled_m, progress.matched_level)
    }?.let { point -> point.building?.let { it to point.level } }
    val physicalFloor = controller.walkingFloor?.takeIf {
        it.level > 0 && it.level in scene?.floorsOf(it.building).orEmpty()
    }
    var offeredFloor by remember(scene) { mutableStateOf<WalkingFloor?>(null) }
    LaunchedEffect(scene, physicalFloor) {
        if (offeredFloor == physicalFloor) return@LaunchedEffect
        offeredFloor = physicalFloor
        if (request == null && physicalFloor != null && !navigation.open && physicalFloor.building in campus.byId) {
            route.place = physicalFloor.building; route.floor = physicalFloor.level; closed = false; snap = 0
        }
    }
    LaunchedEffect(scene, buildingId, floor, selected?.id, request, paints, navigation.open, navigatedFloor, physicalFloor) {
        val active = scene ?: return@LaunchedEffect
        if (request != null) return@LaunchedEffect
        if (physicalFloor != null) {
            val key = "physical/${physicalFloor.building}/${physicalFloor.level}"
            val matching = paints.takeIf { buildingId == physicalFloor.building && floor == physicalFloor.level }.orEmpty()
            if (entered != key) {
                active.enter(physicalFloor.building, physicalFloor.level, matching, padding, controller.pose.pitch,
                    emptyList(), entered == null, density, fitCamera = false)
                entered = key
            } else active.paintRooms(matching)
            return@LaunchedEffect
        }
        if (navigation.open) {
            val walk = navigatedFloor?.takeIf { (building, level) -> level in active.floorsOf(building) }
            if (walk != null) {
                val (building, level) = walk
                val key = "walking/$building/$level"
                if (entered != key) {
                    active.enter(building, level, emptyList(), padding, controller.pose.pitch, emptyList(),
                        entered == null, density, fitCamera = false)
                    entered = key
                }
            } else if (active.openBuilding != null) { active.exit(); entered = null }
            return@LaunchedEffect
        }
        if (buildingId != null && floor != null && active.hasFloors(buildingId)) {
            val key = "$buildingId/$floor/${picked?.id}"
            if (entered == "physical/$buildingId/$floor") {
                // An ordinary zoom back out keeps the same open floor and
                // camera; a fresh panel selection still has its original fit.
                entered = key
                active.paintRooms(paints)
            } else if (entered != key) {
                val rows = active.roomsOf(buildingId, floor)
                val focus = (if (picked != null) rows.filter { it.id == picked.id } else rows).map { it.geometry }
                active.enter(buildingId, floor, paints, padding, controller.pose.pitch, focus, entered == null, density)
                entered = key
            } else active.paintRooms(paints)
        } else {
            if (active.openBuilding != null) { active.exit(); entered = null }
            (selected?.centre?.toDoubleArray() ?: buildingId?.let(active::centreOf))?.let { active.focus(it, false) }
        }
    }
    LaunchedEffect(route.event, controller.surface, request, navigation.open) {
        if (request != null || navigation.open) return@LaunchedEffect
        val event = route.event ?: return@LaunchedEffect
        openEvent = events.firstOrNull { it.id == event.id } ?: event
        controller.move(listOf(event.lng,event.lat), 17.5, duration = 900.0)
    }
    val labels = remember(model, scene, classrooms) {
        val active = model ?: return@remember emptyList<LabelInfo>()
        val teaching = classrooms.mapTo(HashSet()) { "${it.campus}/${it.building}" }
        buildList {
            for (building in active.buildings) {
                val place = campus.byId[building.id]; val name = place?.names?.firstOrNull() ?: continue
                val rule = Labels.rule(place, campus.byId, building.id in teaching)!!
                add(LabelInfo(building.id, name, boundsOf(building.geometry).centre, building.height, rule.minZoom, rule.priority, building.id in teaching, false))
            }
            for (place in campus.places) {
                val name = place.names.firstOrNull() ?: continue
                val rule = place.centre?.let { Labels.rule(place, campus.byId) } ?: continue
                add(LabelInfo(place.id, name, place.centre.toDoubleArray(), 0.0, rule.minZoom, rule.priority, false, true))
            }
        }.inPlacementOrder()
    }
    Box(Modifier.fillMaxSize().background(Ink.sunken)) {
        var canvas by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
        Box(Modifier.fillMaxSize().onSizeChanged { canvas = it }) {
            if (source != null) key(source) {
                CampusMap(controller, source, (scene?.night ?: 0f) > .55f, access.granted, onLocationStatus = { status = it },
                    onReady = {}, onTap = { hit ->
                        if (hit?.room != null && hit.room in campus.byId) {
                            route.place = hit.room; route.floor = null; snap = 1
                        } else if (hit?.building != null && hit.building in campus.byId) {
                            if (scene?.openBuilding != hit.building) { route.place = hit.building; route.floor = null; snap = 0 }
                        } else if (route.place != null) {
                            route.place = null; route.floor = null; snap = 0
                        }
                    },
                    onLongPress = { draft = it },
                    onFailure = ::fail,
                    routeState = navigation, onRoute = runtime::choose, modifier = Modifier.fillMaxSize())
            }
            if (controller.surface == null) {
                Box(Modifier.matchParentSize().background(Ink.sunken), contentAlignment = Alignment.Center) {
                    ProgressLine("正在打开校园地图…", Modifier.padding(horizontal = Linen.Space.xl.dp))
                }
            }
            val visible = remember(events, route.event, now.date) {
                (events + listOfNotNull(route.event?.takeIf { e -> events.none { it.id == e.id } })).filter { !it.over(now.date) }
            }
            val ground = remember(files, campus.repository) {
                files?.takeIf { it.repository === campus.repository }
                    ?.let { groundLabels(it.files.manifest) }.orEmpty()
            }
            val active = scene
            val open = active?.let { s -> s.openBuilding?.let(s::hasFloors) } == true
            val rows = if (open && floor != null) active.roomsOf(active.openBuilding!!, floor) else emptyList()
            val cores = if (open && floor != null) active.coresOf(active.openBuilding!!, floor) else emptyList()
            val flatten = if (open) active.flatten else 1f
            val watched = remember(labels, ground, visible, rows, cores, flatten) {
                buildMap {
                    for (label in labels) put("label/"+label.id, MapAnchor(label.at.toList(),
                        if (label.place) null else label.height*flatten, if (label.place) null else label.id))
                    for (label in ground) put(label.key, MapAnchor(label.at.take(2), label.at[2]))
                    for (event in visible) put("event/"+event.id, MapAnchor(listOf(event.lng,event.lat)))
                    fun geometry(key: String, row: kotlinx.serialization.json.JsonObject) {
                        val box = boundsOf(row)
                        put(key, MapAnchor(box.centre.toList(), floor = true))
                        put("$key/lo", MapAnchor(listOf(box.west,box.south), floor = true))
                        put("$key/hi", MapAnchor(listOf(box.east,box.north), floor = true))
                    }
                    for (row in rows) geometry("room/"+row.id,row.geometry)
                    for ((index,core) in cores.withIndex()) geometry("core/$index",core.geometry)
                }
            }
            LaunchedEffect(controller.surface,watched) { controller.watchLabels(watched) }
            val projected = controller.projected
            val zoom = controller.pose.zoom
            val placed = remember(projected, zoom, scene, open, labels, freeBy, paints, canvas, density, day, rows, cores, visible) {
                if (active == null || canvas.width == 0) emptyList() else buildList<Placed> {
                    val placement = LabelPlacement(canvas.width, canvas.height, density, if (day != null) freeBy else null)
                    for (label in labels) {
                        if (zoom < label.minZoom || (open && (label.id == active.openBuilding || label.place))) continue
                        val (x,y) = projected["label/"+label.id] ?: continue
                        val card = placement.place(label.id, label.text, label.teach, x, y) ?: continue
                        add(Placed(label.id, label.text, card.count, card.x, card.y, if (label.teach) "teach" else if (label.priority >= 3) "minor" else "plain") { route.place = label.id; route.floor = null; snap = 0 })
                    }
                    fun wide(key: String, limit: Int): Boolean {
                        val a=projected["$key/lo"] ?: return false
                        val b=projected["$key/hi"] ?: return false
                        return hypot(a.x-b.x,a.y-b.y) / density * .62 >= limit && zoom >= 17.4
                    }
                    if (open && floor != null) {
                        for (paint in paints) {
                            val key = "room/"+paint.id
                            val (x,y) = projected[key] ?: continue
                            if (paint.tier != "picked" && !wide(key,20)) continue
                            add(Placed(paint.id,paint.label,null,x.toInt(),y.toInt(),"room-${paint.tier}",null))
                        }
                        for ((index,core) in cores.withIndex()) {
                            val key = "core/$index"
                            val (x,y) = projected[key] ?: continue
                            if (!wide(key,22)) continue
                            add(Placed(key,mapOf("stairs" to "楼梯","wc" to "卫生间","lift" to "电梯")[core.kind].orEmpty(),null,x.toInt(),y.toInt(),"core",null))
                        }
                    }
                    for (event in visible) {
                        val (x,y) = projected["event/"+event.id] ?: continue
                        if (x < -40 || x > canvas.width + 40 || y < 0 || y > canvas.height) continue
                        add(Placed("event-" + event.id,event.title,null,x.toInt(),y.toInt(),"event") { openEvent = event })
                    }
                }
            }
            BaseMapMarks(controller, ground, scene?.night ?: 0f)
            val mark = marks()
            val nightScene = (scene?.night ?: 0f) > .55f
            if (route.tab == "map") SystemBarIcons(light = nightScene, restoreLight = dark)
            placed.forEach { item -> key(item.key) { MapLabel(item, nightScene, mark.free) } }
        }
        if (navigation.open) {
            NavigationScreen(navigation, runtime, controller, access.granted, requestLocation, pick = { origin -> picker = origin }, places = if (navigation.active) runtime.places() else campus.byId,
                viewFloor = { place -> runtime.stop(close = true); route.place = place.id; route.floor = Routing.floor(place)?.toIntOrNull() })
        } else {
            PlaceSearchBar(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(start = 12.dp, top = 12.dp, end = 68.dp),
                choose = { campusOpen = true }) {
                route.open("/search/?scope=place", BuildConfig.SITE_ORIGIN)
                route.searchFocus = true
            }
            if (hinting) Box(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 64.dp, end = 12.dp).clip(RoundedCornerShape(8.dp)).background(Ink.text).padding(horizontal = 10.dp, vertical = 6.dp)) {
                Column { Plain("拖动小球旋转视角 · 点按回正", 12.5.sp, Ink.paper); Plain("双指也能旋转，上下滑动调俯仰", 12.5.sp, Ink.paper) }
            }
            Column(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 3.dp, end = 3.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val bearing = controller.pose.bearing
                val needle = marks().danger
                val faint = Ink.faint
                val pitch = controller.pose.pitch
                MapBall(bearing, pitch, turning || hinting, Ink.paper, Ink.text, faint.copy(alpha = .8f), Ink.muted, needle, Modifier.size(58.dp).pointerInput(Unit) { detectDragGestures(onDragStart = { turning = true }, onDragEnd = { turning = false }, onDragCancel = { turning = false }) { _, drag -> scene?.steer(drag.x / density * .9, -drag.y / density * .5) } }.clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) { scene?.square() }.testTag("tilt"))
                if (!navigation.active) Box(Modifier.sizeIn(minWidth = Linen.Size.target.dp, minHeight = Linen.Size.target.dp).clip(RoundedCornerShape(10.dp)).background(Ink.paper)
                    .border(1.dp, Ink.line, RoundedCornerShape(10.dp)).clickable { viewsOpen = true }.testTag("world-views"),
                    contentAlignment = Alignment.Center) { Plain("视图", 13.sp, Ink.text, FontWeight.Medium) }
                if (floors.isNotEmpty()) Column(Modifier.heightIn(max = (screenDp.dp * .35f)).clip(RoundedCornerShape(8.dp)).background(Ink.paper).border(1.dp, Ink.line, RoundedCornerShape(8.dp)).verticalScroll(rememberScrollState())) {
                    floors.reversed().forEach { level ->
                        val on = level == floor
                        val free = inBuilding.any { it.floor.toIntOrNull() == level && day != null && reader?.at(day, it.id, moment.min)?.busy == false }
                        Box(Modifier.size(Linen.Size.target.dp).background(if (on) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                            .semantics { contentDescription = "${level} 层" }.selectable(on, role = Role.RadioButton) {
                            if (!controller.selectWalkingFloor(buildingId, level)) {
                                route.place = buildingId; route.floor = level
                            }
                        }, contentAlignment = Alignment.Center) {
                            Plain(level.toString(), 13.sp, if (on) MaterialTheme.colorScheme.onPrimaryContainer else Ink.muted, if (on) FontWeight.SemiBold else FontWeight.Normal)
                            if (free && !on) Box(Modifier.align(Alignment.TopEnd).padding(6.dp).size(4.dp).clip(RoundedCornerShape(2.dp)).background(marks().free))
                        }
                    }
                }
                Box(Modifier.size(Linen.Size.target.dp).semantics { contentDescription = "定位" }.clip(RoundedCornerShape(8.dp)).background(Ink.paper).border(1.dp, Ink.line, RoundedCornerShape(8.dp)).clickable { if (access.granted) controller.cycleFollow() else requestLocation() }, contentAlignment = Alignment.Center) {
                    Plain("◎", 18.sp, if (controller.follow != FollowMode.None) Ink.brand else Ink.text)
                }
            }
            if (closed) Row(Modifier.align(Alignment.BottomStart).padding(12.dp).heightIn(min = Linen.Size.target.dp).clip(RoundedCornerShape(8.dp)).background(Ink.paper).border(1.dp, Ink.line, RoundedCornerShape(8.dp)).clickable { closed = false; snap = 0 }.padding(horizontal = 12.dp).testTag("open-sheet"), verticalAlignment = Alignment.CenterVertically) {
                Plain(hm(moment.min), 14.sp, weight = FontWeight.SemiBold)
            } else BoxWithConstraints(Modifier.fillMaxSize()) {
                val full = (maxHeight - 90.dp).coerceAtLeast(0.dp)
                val base = peek.dp.coerceAtMost(full)
                val target = when (snap) { 2 -> full; 1 -> maxOf(base, maxHeight * .56f).coerceAtMost(full); else -> base }
                val animated by animateDpAsState(target, label = "sheet")
                val shown = dragPeek?.let { with(LocalDensity.current) { it.toDp() } } ?: animated
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(shown).clip(RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp)).background(Ink.paper)) {
                    var startPeek by remember { mutableFloatStateOf(0f) }
                    val targetPx = with(LocalDensity.current) { target.toPx() }
                    val fullPx = with(LocalDensity.current) { full.toPx() }
                    val minPx = with(LocalDensity.current) { base.toPx() }
                    Box(Modifier.fillMaxWidth().height(18.dp).pointerInput(snap, targetPx, fullPx) {
                        detectDragGestures(onDragStart = { startPeek = targetPx; dragPeek = targetPx }, onDragEnd = {
                            val moved = (dragPeek ?: startPeek) - startPeek
                            if (abs(moved) > 6) snap = if (moved > 0) min(2, snap + 1) else max(0, snap - 1)
                            dragPeek = null
                        }, onDragCancel = { dragPeek = null }) { change, amount ->
                            change.consume()
                            dragPeek = ((dragPeek ?: startPeek) - amount.y).coerceIn(minPx, fullPx)
                        }
                    }.pointerInput(snap) { detectTapGestures { snap = if (snap > 0) 0 else 1 } }, contentAlignment = Alignment.Center) {
                        Box(Modifier.size(32.dp, 3.dp).clip(RoundedCornerShape(2.dp)).background(Ink.line))
                    }
                    MapTimeControls(route, state, moment, now) {
                        route.place = null; route.floor = null; snap = 0; closed = true
                    }
                    Box(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                        Panel(route, state, campus, selected, openBuilding, picked, floor, floors, inBuilding, classrooms, roomById, schedule, moment, reader, freeBy, runtime, scene,
                            events.filter { !it.over(now.date) }.sortedBy { it.at ?: "~" }, onEvent = { event -> openEvent = event; controller.move(listOf(event.lng,event.lat), 17.5, duration = 900.0) }) { snap = it }
                    }
                }
            }
        }
    }
    picker?.let { origin ->
        var query by remember { mutableStateOf("") }
        PlainSheet(if (origin) "从哪里出发" else "到哪里", { picker = null }) {
            SearchField(query, "搜地点或教室", Modifier.padding(vertical = 8.dp)) { query = it }
            // Found by what a row says (a room as 教1-101, a place by its names), never by its id, which no one reads.
            val hits = remember(query) { if (query.isBlank()) emptyList() else campus.places.filter { place -> place.kind != "floor" && place.kind != "campus" && ((if (place.kind == "room") listOf(Names.room(place.id)) else emptyList()) + place.names).any { it.contains(query.trim(), true) } }.take(40) }
            LazyColumn(Modifier.heightIn(max = 420.dp)) {
                if (origin) item { KeyRow(null, "我的位置", onClick = { runtime.origin(null); picker = null }) }
                items(hits, key = { it.id }) { place -> KeyRow(null, if (place.kind == "room") Names.room(place.id) else place.displayName(campus.byId), place.category, onClick = { if (origin) runtime.origin(place) else runtime.destination(place); picker = null }) }
            }
        }
    }
    draft?.let { at ->
        val near = remember(at) { CampusEvents.nearest(campus.byId.values, at.longitude, at.latitude) }
        var title by remember(at) { mutableStateOf("") }
        var note by remember(at) { mutableStateOf("") }
        var dayOffset by remember(at) { mutableIntStateOf(0) }
        var clock by remember(at) { mutableStateOf("19:00") }
        PlainSheet("标记校园活动", { draft = null }) {
            Plain(near?.let { "位置：${it.displayName(campus.byId)} 附近" } ?: "位置：地图上长按的地方", 13.5.sp, Ink.muted, modifier = Modifier.padding(bottom = 10.dp))
            Field(title, "活动名称", { title = it }, Modifier.padding(bottom = 10.dp), hint = "如人工智能前沿讲座")
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(bottom = 10.dp)) {
                Choice("活动日期", listOf(ChoiceOption("0", "今天"), ChoiceOption("1", "明天"), ChoiceOption("2", "后天"), ChoiceOption("-1", "不定")), dayOffset.toString(), Modifier.weight(1f)) { dayOffset = it.toInt() }
                if (dayOffset >= 0) Field(clock, "开始时间", { clock = it.filter { c -> c.isDigit() || c == ':' }.take(5) }, Modifier.width(106.dp), hint = "19:00")
            }
            Field(note, "说明（选填）", { note = it }, Modifier.padding(bottom = 14.dp), hint = "报告人、主办方、需要带什么", minLines = 2, maxLines = 5)
            val time = if (dayOffset < 0) null else Regex("^(\\d{1,2}):(\\d{2})$").find(clock)?.destructured?.let { (h, m) -> h.toInt().takeIf { it < 24 }?.let { hour -> m.toInt().takeIf { it < 60 }?.let { minute -> now.date.plusDays(dayOffset.toLong()).atTime(hour, minute) } } }
            ActionButton("标记在地图上", go = true, enabled = title.isNotBlank() && (dayOffset < 0 || time != null), modifier = Modifier.fillMaxWidth()) {
                val event = CampusEvent(java.util.UUID.randomUUID().toString(), title.trim().take(40), at.longitude, at.latitude, near?.id, time?.toString(), note.trim().take(200))
                keep(events + event); draft = null; openEvent = event
            }
        }
    }
    openEvent?.let { event ->
        val kept = events.any { it.id == event.id }
        val nearPlace = event.near?.let(campus.byId::get)
        val nearName = nearPlace?.displayName(campus.byId)
        PlainSheet(event.title, { openEvent = null; if (!kept && route.event?.id == event.id) route.event = null }) {
            Plain(listOfNotNull(event.time?.let(::eventTime), nearName?.let { "$it 附近" }).joinToString(" · ").ifEmpty { "时间未定" }, 14.sp, Ink.muted, modifier = Modifier.padding(bottom = 8.dp))
            if (event.note.isNotBlank()) Plain(event.note, 14.5.sp, modifier = Modifier.padding(bottom = 12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 4.dp)) {
                if (nearPlace != null) ActionButton("去这里", go = true, modifier = Modifier.weight(1f)) { openEvent = null; route.directions(nearPlace.id) }
                ActionButton("分享", modifier = Modifier.weight(1f)) {
                    val text = CampusEvents.message(BuildConfig.SITE_ORIGIN, event, nearName)
                    context.startActivity(android.content.Intent.createChooser(android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text), "分享活动地点"))
                }
            }
            if (kept) KeyRow(null, "删除这个标记", color = marks().danger, onClick = { keep(events.filter { it.id != event.id }); openEvent = null })
            else KeyRow(null, "收下这个活动", "保存在我的地图上，到时间前都能看到", chevron = true, onClick = { keep(events + event); route.event = null; openEvent = event })
        }
    }
    if (viewsOpen) PlainSheet(WorldCopy.modeLabel, { viewsOpen = false }) {
        KeyRow(null, WorldCopy.map, "地点、空教室和路线", trailing = { Plain("当前", 12.5.sp, Ink.brand) }, onClick = { viewsOpen = false })
        KeyRow(null, WorldCopy.game, WorldCopy.experimental, chevron = true, onClick = { viewsOpen = false; route.tab = "world" })
    }
    if (campusOpen) PlainSheet("校区", { campusOpen = false }) {
        KeyRow(null, "仙林", "${model?.buildings?.size ?: ""} 栋楼", trailing = { Plain("当前", 12.5.sp, Ink.brand) })
        KeyRow(null, "三牌楼", "地图资料收集中 · 敬请期待", color = Ink.faint)
        KeyRow(null, "锁金", "地图资料收集中 · 敬请期待", color = Ink.faint)
    }
}

/** The status bar sits on the scene here, so its icons follow the scene's light rather than the theme's. */
@Composable private fun SystemBarIcons(light: Boolean, restoreLight: Boolean) {
    val view = androidx.compose.ui.platform.LocalView.current
    val window = (view.context as? android.app.Activity)?.window ?: return
    DisposableEffect(light, restoreLight) {
        val bars = androidx.core.view.WindowCompat.getInsetsController(window, view)
        bars.isAppearanceLightStatusBars = !light
        onDispose { bars.isAppearanceLightStatusBars = !restoreLight }
    }
}

@Composable private fun MapLabel(item: Placed, night: Boolean, free: Color) {
    val text = when {
        item.kind == "teach" -> Ink.text
        item.kind == "room-picked" || item.kind == "event" -> Ink.paper
        item.kind == "room-long" -> if (night) Color(0xFF052A23) else Color.White
        item.kind.startsWith("room-busy") || item.kind == "room-other" -> if (night) Color(0xFF7D8186) else Color(0xFF7E8389)
        item.kind.startsWith("room") -> if (night) Color(0xFFC9F4EA) else Color(0xFF0B5C4C)
        item.kind == "core" || item.kind == "minor" -> Color(0xFF8A8E94)
        else -> if (night) Color(0xFFC4C7CB) else Color(0xFF46494E)
    }
    val base = Modifier.layout { measurable, constraints ->
        val placeable = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
        layout(0, 0) { placeable.place(IntOffset(item.x - placeable.width / 2, item.y - placeable.height / 2)) }
    }.then(when (item.kind) {
        "teach" -> Modifier.clip(RoundedCornerShape(6.dp)).background(Ink.paper).border(1.dp, Ink.line, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 4.dp)
        "room-picked" -> Modifier.clip(RoundedCornerShape(5.dp)).background(Ink.text).padding(horizontal = 7.dp, vertical = 3.dp)
        "event" -> Modifier.clip(RoundedCornerShape(12.dp)).background(Ink.brand).padding(horizontal = 9.dp, vertical = 4.dp)
        else -> Modifier
    }).then(if (item.tap != null) Modifier.clickable(onClick = item.tap) else Modifier)
    Row(base) {
        if (item.kind == "event") Plain("● ", 10.sp, Ink.paper)
        val size = when { item.kind == "teach" || item.kind == "room-picked" || item.kind == "event" -> 12.sp; item.kind == "core" -> 9.5.sp; item.kind.startsWith("room") || item.kind == "minor" -> 10.5.sp; else -> 11.5.sp }
        Plain(item.text, size, text, if (item.kind == "teach" || item.kind == "room-picked" || item.kind == "event") FontWeight.SemiBold else FontWeight.Medium, maxLines = 1)
        item.count?.let { Plain(" $it", 12.sp, if (it > 0) free else Ink.faint, FontWeight.SemiBold) }
    }
}

@Composable internal fun MapTimeControls(route: Route, state: AcademicState, moment: Moment, now: Moment, close: () -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    val isNow = route.moment == null
    val date = (if (moment.date == now.date) "今天" else WEEKDAYS[moment.date.dayOfWeek.value]) +
        " " + dateLabel(moment.date) + (state.holidays[moment.date]?.let { " · $it" } ?: "")
    val closeButton: @Composable () -> Unit = {
        IconButton(close, Modifier.size(Linen.Size.target.dp).testTag("close-sheet")) {
            Icon(Icons.Outlined.Close, "关闭面板", Modifier.size(18.dp), tint = Ink.muted)
        }
    }
    val days: @Composable () -> Unit = {
        StepAction("前一天", previous = true) { route.moment = moment.date.minusDays(1) to moment.min }
        TextAction("现在", { route.moment = null }, muted = isNow)
        StepAction("后一天", previous = false) { route.moment = moment.date.plusDays(1) to moment.min }
    }
    val rulerHeight = 23.dp + with(LocalDensity.current) { 15.sp.toDp() }
    val ruler: @Composable () -> Unit = {
        Ruler(state.periods, moment, now, Modifier.height(rulerHeight)) { route.moment = moment.date to it }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        // A detached ruler must leave a full target for both the toolbar and the first result.
        val inlineRuler = maxHeight >= (rulerHeight + Linen.Size.target.dp) * 2
        Column {
            PageControls(compact = {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).heightIn(min = Linen.Size.target.dp)
                        .clickable(role = Role.Button, onClickLabel = "选择时间") { choosing = true },
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
                        Plain(hm(moment.min), 16.sp, weight = FontWeight.SemiBold, maxLines = 1)
                        Chevron(expanded = true)
                    }
                    TextAction("现在", { route.moment = null }, muted = isNow)
                    closeButton()
                }
            }) {
                RowWithEnd(Modifier.padding(bottom = 4.dp), end = {
                    Row(verticalAlignment = Alignment.CenterVertically) { days(); closeButton() }
                }) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
                        Plain(hm(moment.min), 19.sp, weight = FontWeight.SemiBold, modifier = Modifier.alignByBaseline())
                        Plain(date, 13.sp, Ink.muted, modifier = Modifier.alignByBaseline())
                    }
                }
                if (!inlineRuler) ruler()
            }
            if (inlineRuler) ruler()
        }
    }
    if (choosing) PlainSheet("选择时间", { choosing = false }) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Linen.Space.s.dp)) {
            Plain("$date · ${hm(moment.min)}", 16.sp, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically) { days() }
            ruler()
            TextAction("完成", { choosing = false })
        }
    }
}

@Composable private fun Ruler(periods: List<TeachingPeriod>, moment: Moment, now: Moment, modifier: Modifier, onChange: (Int) -> Unit) {
    val mark = marks(); val ink = Ink.text; val sunken = Ink.sunken
    var width by remember { mutableIntStateOf(1) }
    fun pick(x: Float) = (((RULER_START + (x / width).coerceIn(0f, 1f) * (RULER_END - RULER_START)) / 5).roundToInt() * 5)
    val percent = { minutes: Int -> ((minutes.coerceIn(RULER_START, RULER_END) - RULER_START).toFloat() / (RULER_END - RULER_START)) }
    BoxWithConstraints(modifier.fillMaxWidth().onSizeChanged { width = it.width }
        .pointerInput(moment.date) { detectTapGestures { onChange(pick(it.x)) } }
        .pointerInput(moment.date) { detectDragGestures { change, _ -> change.consume(); onChange(pick(change.position.x)) } }
        .drawBehind {
            val top = 9.dp.toPx(); val bar = 8.dp.toPx()
            drawRect(sunken, Offset(0f, top), androidx.compose.ui.geometry.Size(size.width, bar))
            for (period in periods) {
                val start = percent(clock(period.start)) * size.width; val end = percent(clock(period.end)) * size.width
                drawRect(ink.copy(alpha = .14f), Offset(start, top), androidx.compose.ui.geometry.Size(end - start, bar))
            }
            if (moment.date == now.date) drawRect(mark.now, Offset(percent(now.min) * size.width - 1, 5.dp.toPx()), androidx.compose.ui.geometry.Size(1.5.dp.toPx(), 16.dp.toPx()))
            drawRect(ink, Offset(percent(moment.min) * size.width - 1.5.dp.toPx(), 3.dp.toPx()), androidx.compose.ui.geometry.Size(3.dp.toPx(), 20.dp.toPx()))
        }) {
        val halfLabel = with(LocalDensity.current) { 10.5.sp.toDp() * .7f }
        val hours = if (maxWidth * percent(8 * 60) >= halfLabel) 8..20 step 2 else 10..18 step 4
        for (hour in hours) {
            val x = maxWidth * percent(hour * 60) - halfLabel
            Box(Modifier.align(Alignment.BottomStart).offset(x = x).width(halfLabel * 2), contentAlignment = Alignment.Center) {
                Plain(hour.toString(), 10.5.sp, Ink.faint, maxLines = 1, lineHeight = 15.sp)
            }
        }
    }
}

@Composable private fun Panel(route: Route, state: AcademicState, campus: CampusPackage, selected: Place?, building: Place?, picked: Place?, floor: Int?, floors: List<Int>, inBuilding: List<Room>, classrooms: List<Room>, roomById: Map<String, Room>,
                              schedule: RoomSchedule, moment: Moment, reader: RoomReader?, freeBy: Map<String, Pair<Int, Int>>, runtime: NavigationRuntime, scene: Scene?,
                              events: List<CampusEvent>, onEvent: (CampusEvent) -> Unit, onSnap: (Int) -> Unit) {
    val browser = LocalUriHandler.current
    val mark = marks()
    val day = schedule.day
    fun openRoom(id: String) { route.place = id; route.floor = null; onSnap(1) }
    if (reader == null) return
    if (picked != null && building != null) {
        val room = roomById[picked.id]
        val current = if (inBuilding.any { it.id == picked.id }) reader.at(day, picked.id, moment.min) else null
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item {
                Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.Top) {
                    Plain(picked.title?.let { "$it ${picked.names.firstOrNull().orEmpty()}" } ?: Names.room(picked.id), 20.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                }
                Plain(listOfNotNull("${building.names.firstOrNull().orEmpty()} $floor 层", room?.seats?.let { "$it 座" }, room?.kinds?.firstOrNull()?.removePrefix("仙林")).joinToString(" · "), 13.5.sp, Ink.muted)
                if (current != null) {
                    if (day == null) schedule.Status()
                    else if (current.busy) Plain((if (current.current != null) "上课中" else "有人用") + "，到 ${hm(current.until)}", 14.sp, Ink.text, modifier = Modifier.padding(vertical = 12.dp))
                    else Plain(if (current.minutes > 0) "空闲，到 ${hm(current.until)}，还能待 ${durationText(current.minutes)}" else "空闲，今天没课了", 14.sp, mark.free, FontWeight.Medium, modifier = Modifier.padding(vertical = 12.dp))
                    if (day != null) PeriodStrip(state.periods, current, moment.min)
                }
                Row(Modifier.padding(top = 12.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (current != null) ActionButton("这间的课表", modifier = Modifier.weight(1f)) { route.timetable("room", picked.id, at = moment.date) }
                    ActionButton("去这里", go = true, modifier = Modifier.weight(1f)) { route.directions(picked.id) }
                }
                KeyRow(null, "给这里拍张照", "在浏览器提交门牌或入口照片", chevron = true, onClick = {
                    val name = picked.title?.let { "$it ${picked.names.firstOrNull().orEmpty()}" } ?: Names.room(picked.id)
                    browser.openUri(photoLink(picked, name, building))
                })
            }
            items(current?.occupants.orEmpty(), key = { it.occupant.id + it.start }) { row ->
                Row(Modifier.fillMaxWidth().topHairline(Ink.line).clickable { route.timetable("course", Names.course(row.occupant.course)) }.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Plain("${hm(row.start)}–${hm(row.end)}", 13.5.sp, if (row === current?.current) Ink.text else Ink.muted, if (row === current?.current) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.width(88.dp))
                    Column { Plain(Names.course(row.occupant.course) + if (row.occupant.kind == "exam") " · 考试" else "", 13.5.sp); Plain((row.occupant.teachers + row.occupant.classes.take(2)).joinToString(" "), 12.sp, Ink.faint, maxLines = 1) }
                }
            }
            if (current != null && day != null && current.occupants.isEmpty()) item { Plain("今天没有排课", 14.sp, Ink.faint, modifier = Modifier.padding(14.dp)) }
        }
        return
    }
    if (building != null && (inBuilding.isNotEmpty() || floors.isNotEmpty())) {
        val inFloor = inBuilding.filter { floor == null || it.floor.toIntOrNull() == floor }
        val free = inFloor.map { it to reader.at(day, it.id, moment.min) }.filter { day != null && !it.second.busy }.sortedByDescending { it.second.minutes }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item {
                Row(Modifier.padding(top = 8.dp)) {
                    Plain(building.names.firstOrNull().orEmpty() + (floor?.let { " $it 层" } ?: ""), 20.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                }
                if (inFloor.isNotEmpty() && day == null) schedule.Status()
                else Plain(if (inFloor.isNotEmpty()) "${free.size} / ${inFloor.size} 间空闲" + (if (floor != null) " · 全楼 ${freeBy[building.id]?.first ?: 0} 间" else "") else "楼层布局", 13.5.sp, Ink.muted, modifier = Modifier.padding(vertical = 10.dp))
            }
            // A building with opening hours (the library) says whether it is open, and can be gone to, as any place can.
            building.hours?.let { hours ->
                item {
                    val today = hours.week[moment.date.dayOfWeek.value.toString()].orEmpty()
                    val open = Recommendations.status(hours, moment.date.dayOfWeek.value, moment.min)
                    Plain(open.label + " · 今日 " + (today.joinToString(" · ") { "${it[0]}–${it[1]}" }.ifEmpty { "不开放" }), 14.sp, if (open == Recommendations.Open.Open) mark.free else Ink.muted, modifier = Modifier.padding(bottom = 8.dp))
                }
            }
            item { ActionButton("去这里", go = true, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) { route.directions(building.id) } }
            item { KeyRow(null, "整栋楼的安排", chevron = true, onClick = { route.search(within = building.id) }) }
            if (inFloor.isNotEmpty()) items(free, key = { it.first.id }) { (room, status) -> RoomRow(room, status) { openRoom(room.id) } }
            else if (floor != null) items(scene?.roomsOf(building.id, floor).orEmpty(), key = { it.id }) { row ->
                val place = campus.byId[row.id]
                KeyRow(null, place?.title ?: place?.names?.firstOrNull() ?: row.id, place?.names?.firstOrNull().takeIf { place?.title != null }, onClick = { openRoom(row.id) })
            }
            if (day != null && inFloor.isNotEmpty() && free.isEmpty()) item { Box(Modifier.fillMaxWidth().padding(vertical = 24.dp), contentAlignment = Alignment.Center) { Plain("这一层此刻没有空教室", 14.sp, Ink.faint) } }
        }
        return
    }
    if (selected != null) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item {
                Row(Modifier.padding(top = 8.dp)) {
                    Plain(selected.displayName(campus.byId), 20.sp, weight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                }
                selected.category?.let { Plain(it, 13.5.sp, Ink.muted) }
                selected.hours?.let { hours ->
                    val today = hours.week[moment.date.dayOfWeek.value.toString()].orEmpty()
                    val open = Recommendations.status(hours, moment.date.dayOfWeek.value, moment.min)
                    Plain(open.label + " · 今日 " + (today.joinToString(" · ") { "${it[0]}–${it[1]}" }.ifEmpty { "不开放" }), 14.sp, if (open == Recommendations.Open.Open) mark.free else Ink.muted, modifier = Modifier.padding(vertical = 12.dp))
                }
                ActionButton("去这里", go = true, modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp)) { route.directions(selected.id) }
                KeyRow(null, "这里的一切", chevron = true, onClick = { route.search(within = selected.id) })
                KeyRow(null, "给这里拍张照", "在浏览器提交楼门、入口或店面照片", chevron = true, onClick = { browser.openUri(photoLink(selected, selected.displayName(campus.byId))) })
                selected.hours?.let { hours -> DayOfWeek.entries.forEach { day ->
                    Row(Modifier.fillMaxWidth().topHairline(Ink.line).padding(vertical = 5.dp)) {
                        Plain(WEEKDAYS[day.value], 13.sp, Ink.muted, modifier = Modifier.weight(1f))
                        Plain(hours.week[day.value.toString()].orEmpty().joinToString("、") { "${it[0]}–${it[1]}" }.ifEmpty { "不开放" }, 13.sp, Ink.muted)
                    }
                } }
            }
        }
        return
    }
    // The moment on the ruler decides what is worth going to; rooms are one kind of place among them.
    val weekday = moment.date.dayOfWeek.value
    val spots = remember(campus, weekday, moment.min) { Recommendations.of(campus.byId.values, weekday, moment.min, checkNotNull(campus.byId[cn.studev.BuildConfig.DEFAULT_CAMPUS]?.centre) { "the map data has no campus ${cn.studev.BuildConfig.DEFAULT_CAMPUS}" }) }
    val free = if (day == null) null else classrooms.count { !reader.at(day, it.id, moment.min).busy }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp)) {
        item { Plain("此刻可以去", 13.5.sp, Ink.muted, modifier = Modifier.padding(vertical = 10.dp)) }
        items(spots, key = { it.place.id }) { spot ->
            val statusColor = when (spot.status) {
                Recommendations.Open.Open -> mark.free
                Recommendations.Open.Closing -> mark.warning
                else -> Ink.faint
            }
            Row(Modifier.fillMaxWidth().topHairline(Ink.line)
                .clickable { route.place = spot.place.id; route.floor = null; onSnap(1) }
                .padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(Ink.sunken), contentAlignment = Alignment.Center) {
                    LineIcon(Navigation.entries.getValue("map").icon)
                }
                Column(Modifier.weight(1f)) {
                    Plain(spot.place.displayName(campus.byId), 14.5.sp, weight = FontWeight.Medium)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        if (spot.status.label.isNotEmpty()) {
                            Box(Modifier.size(5.dp).clip(RoundedCornerShape(50)).background(statusColor))
                            Plain(spot.status.label, 12.5.sp, statusColor)
                        }
                        spot.place.category?.let { Plain(it, 12.5.sp, Ink.muted) }
                    }
                }
                Chevron(color = Ink.faint)
            }
        }
        if (free != null) item { KeyRow(null, "$free 间空教室", chevron = true, onClick = { route.rooms(moment.date to moment.min) }) }
        else item { schedule.Status() }
        item { Plain(if (events.isEmpty()) "校园活动 · 长按地图任意位置，标记讲座、社团活动的地点" else "校园活动", 13.5.sp, Ink.muted, modifier = Modifier.padding(top = 18.dp, bottom = 6.dp)) }
        items(events, key = { "event-" + it.id }) { event ->
            KeyRow(null, event.title, listOfNotNull(event.time?.let(::eventTime), event.near?.let(campus.byId::get)?.displayName(campus.byId)?.let { "$it 附近" }).joinToString(" · ").ifEmpty { null }, chevron = true, onClick = { onEvent(event) })
        }
    }
}

@Composable private fun RoomRow(room: Room, state: RoomState, onClick: () -> Unit) {
    val free = marks().free
    Row(Modifier.fillMaxWidth().topHairline(Ink.line).clickable(onClick = onClick).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.size(3.dp, 28.dp).clip(RoundedCornerShape(2.dp)).background(free.copy(alpha = when (state.tier) { "long" -> 1f; "mid" -> .55f; else -> .25f })))
        Column(Modifier.weight(1f)) { Plain(Names.room(room.id), 14.5.sp, weight = FontWeight.Medium); Plain(room.seats?.let { "$it 座" } ?: "座位未知", 12.5.sp, Ink.muted) }
        Plain(if (state.minutes > 0) "到 ${hm(state.until)}" else "今天没课了", 12.5.sp, Ink.muted)
    }
}

@Composable private fun PeriodStrip(periods: List<TeachingPeriod>, state: RoomState, min: Int) {
    val busy = marks().exam; val free = marks().free; val now = marks().now
    val gaps = setOf(5, 9)
    Column {
        Row(Modifier.fillMaxWidth().height(22.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            periods.forEach { period ->
                val taken = state.occupants.any { period.period in it.occupant.periods.first()..it.occupant.periods.last() }
                val current = clock(period.start) <= min && min <= clock(period.end)
                Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(if (taken) busy.copy(alpha = .72f) else free.copy(alpha = .11f)).then(if (current) Modifier.border(1.5.dp, now, RoundedCornerShape(2.dp)) else Modifier))
                if (period.period in gaps) Spacer(Modifier.weight(.35f))
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 3.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            periods.forEach { period ->
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Plain(period.period.toString(), 10.sp, Ink.faint) }
                if (period.period in gaps) Spacer(Modifier.weight(.35f))
            }
        }
    }
}

/**
 * Where the campus map opens: over the place product.json names, a little to its south-east as the web and Windows open;
 * a map without it is a broken release, not a place to guess.
 */
private fun opening(campus: cn.studev.data.CampusPackage): MapPoint {
    val opens = cn.studev.BuildConfig.CAMPUS_OPENS
    val centre = checkNotNull(campus.byId[opens]?.centre) { "the map data has no $opens" }
    return MapPoint(centre[0] + .0006, centre[1] - .0002)
}

/** When an activity starts, as people say it: 今天 19:00, 明天 14:30, 11月25日 19:00. */
private fun eventTime(time: java.time.LocalDateTime): String {
    val days = java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.now(), time.toLocalDate())
    val day = when (days) { 0L -> "今天"; 1L -> "明天"; 2L -> "后天"; else -> "${time.monthValue}月${time.dayOfMonth}日" }
    return "%s %02d:%02d".format(day, time.hour, time.minute)
}
