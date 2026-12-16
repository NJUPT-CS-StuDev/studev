package cn.studev.search

import dev.linen.ui.Chip
import dev.linen.ui.EmptyState
import dev.linen.ui.ErrorNotice
import dev.linen.ui.ProgressLine
import dev.linen.ui.Ink
import dev.linen.ui.Plain
import dev.linen.ui.bottomHairline
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import dev.linen.ui.Choice
import dev.linen.ui.ChoiceOption
import dev.linen.ui.PickerSearch
import dev.linen.ui.SelectionField
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.data.Room
import cn.studev.world.*
import java.time.LocalDate

private val naturally = compareBy<String>({ it.takeWhile { c -> !c.isDigit() } }, { it.dropWhile { c -> !c.isDigit() }.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }, { it })

/** Every classroom at a moment: with no words, the rooms dimension of search lists them all, and being complete it falls into buildings and floors by itself. */
@Composable fun RoomsBrowse(state: AcademicState, route: Route, modifier: Modifier = Modifier, onReload: () -> Unit) {
    val now = remember { Moment.of(CampusDay.now()) }
    var date by remember(route.moment) { mutableStateOf(route.moment?.first ?: now.date) }
    var minute by remember(route.moment) { mutableIntStateOf(route.moment?.second ?: now.min) }
    var campus by remember { mutableStateOf("仙林") }
    var building by remember { mutableStateOf<String?>(null) }
    var everything by remember { mutableStateOf(false) }
    val index = state.rooms
    val repository = state.repository
    if (index == null || repository == null || state.periods.isEmpty()) {
        if (state.busy && state.error == null) ProgressLine("正在读取教室…")
        else ErrorNotice(state.error ?: "暂时无法读取教室", "重试", onReload)
        return
    }
    val schedule = rememberRoomSchedule(date, repository)
    val day = schedule.day
    val reader = remember(state.periods) { RoomReader(state.periods) }
    val free = marks().free
    val rooms = remember(index) { index.rooms.filter(RoomReader::classroom) }
    val groups = remember(reader, rooms, day, minute, campus) {
        if (day == null) return@remember emptyList()
        rooms.filter { it.campus == campus }.groupBy { it.building }.toSortedMap(naturally).map { (name, inside) ->
            val floors = inside.groupBy { it.floor }.toSortedMap(naturally).map { (floor, list) -> floor to list.sortedWith(compareBy(naturally) { it.number }).map { it to reader.at(day, it.id, minute) } }
            Triple(name, floors, inside.count { !reader.at(day, it.id, minute).busy } to inside.size)
        }
    }
    val running = state.periods.firstOrNull { clock(it.start) <= minute && minute < clock(it.end) }?.period
    val shown = groups.filter { building == null || it.first == building }
    LazyColumn(modifier.padding(top = 12.dp)) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        Plain(hm(minute), 22.sp, weight = FontWeight.SemiBold)
                        Plain((if (date == now.date) "今天" else WEEKDAYS[date.dayOfWeek.value]) + " " + dateLabel(date), 13.5.sp, Ink.muted)
                    }
                    if (date != now.date || minute != now.min) Chip("现在", { date = now.date; minute = now.min })
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Chip("前一天", { date = date.minusDays(1) })
                    Chip("后一天", { date = date.plusDays(1) })
                }
                val periods = state.periods.sortedBy { it.period }.map {
                    ChoiceOption<Int?>(it.period, "第 ${it.period} 节", "${it.start}–${it.end}")
                }
                SelectionField("节次", running, periods, placeholder = "选择节次") { value ->
                    state.periods.find { it.period == value }?.let { minute = clock(it.start) }
                }
                Choice("校区", listOf("仙林", "三牌楼", "锁金").map { ChoiceOption(it, it) }, campus) {
                    campus = it; building = null
                }
                if (groups.isNotEmpty()) {
                    val options = listOf(ChoiceOption<String?>(null, "全部教学楼")) +
                        groups.map { (name, _, count) -> ChoiceOption<String?>(name, name, "${count.first} / ${count.second} 间空闲") }
                    SelectionField("教学楼", building, options, search = PickerSearch("搜索教学楼", "没有匹配的楼")) { building = it }
                }
                Choice("教室状态", listOf(ChoiceOption(false, "只看空教室"), ChoiceOption(true, "全部教室")), everything) { everything = it }
            }
        }
        if (shown.isEmpty()) item {
            if (day == null) schedule.Status() else EmptyState("这个校区暂无教室安排")
        } else items(shown, key = { it.first }) { (name, floors, count) ->
            FlowRow(Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 6.dp).bottomHairline(Ink.line).padding(bottom = 6.dp),
                horizontalArrangement = Arrangement.SpaceBetween) {
                Plain(name, 17.sp, weight = FontWeight.SemiBold)
                Row(verticalAlignment = Alignment.Bottom) {
                    Plain(count.first.toString(), 12.5.sp, free, FontWeight.SemiBold)
                    Plain(" / ${count.second} 间空闲", 12.5.sp, Ink.muted)
                }
            }
            floors.forEach { (floor, rows) ->
                val visible = if (everything) rows else rows.filter { !it.second.busy }
                if (visible.isNotEmpty()) Row(Modifier.padding(bottom = 6.dp)) {
                    Plain(floor, 12.sp, Ink.faint, modifier = Modifier.width(26.dp).padding(top = 8.dp))
                    BoxWithConstraints(Modifier.weight(1f)) {
                        val width = with(LocalDensity.current) { 44.sp.toDp() } + 24.dp
                        val columns = (maxWidth / width).toInt().coerceIn(1, 6)
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            visible.chunked(columns).forEach { line ->
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    line.forEach { (room, status) -> RoomTile(room, status, free, Modifier.weight(1f)) { if (Names.placed(room.id)) route.map(room.id, date to minute) else route.timetable("room", room.id, "day", date) } }
                                    repeat(columns - line.size) { Spacer(Modifier.weight(1f)) }
                                }
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
}

@Composable private fun RoomTile(room: Room, status: RoomState, free: Color, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(6.dp)
    val fill = when (status.tier) { "long" -> free.copy(alpha = .26f); "mid" -> free.copy(alpha = .14f); "short" -> free.copy(alpha = .06f); else -> Color.Transparent }
    Column(modifier.clip(shape).background(fill).then(if (status.busy) Modifier.border(1.dp, Ink.line, shape) else Modifier).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 6.dp)) {
        Plain(room.number, 14.sp, if (status.busy) Ink.faint else Ink.text, if (status.busy) FontWeight.Normal else FontWeight.SemiBold, maxLines = 1)
        Plain(if (status.busy) "有课" else "到 ${hm(status.until)}", 11.sp, if (status.busy) Ink.faint else Ink.muted, maxLines = 1)
    }
}
