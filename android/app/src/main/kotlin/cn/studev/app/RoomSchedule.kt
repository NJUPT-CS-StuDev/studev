package cn.studev.app

import androidx.compose.runtime.*
import cn.studev.data.AcademicRepository
import cn.studev.data.RoomDay
import cn.studev.design.WorldCopy
import dev.linen.ui.EmptyState
import dev.linen.ui.ErrorNotice
import dev.linen.ui.ProgressLine
import kotlinx.coroutines.CancellationException
import java.time.LocalDate

/** The map and room search must not treat unknown occupancy as a free classroom. */
internal class RoomSchedule(private val result: Result<RoomDay?>?, private val retry: () -> Unit) {
    val day = result?.getOrNull()

    @Composable fun Status() {
        when {
            result == null -> ProgressLine("正在读取教室安排…")
            result.isFailure -> ErrorNotice("暂时无法读取教室安排", "重试", retry)
            day == null -> EmptyState(WorldCopy.roomDayUnknown)
        }
    }
}

/** A new date or a new campus snapshot immediately removes the previous day's counts. */
@Composable internal fun rememberRoomSchedule(date: LocalDate, repository: AcademicRepository?): RoomSchedule {
    var attempt by remember { mutableIntStateOf(0) }
    var result by remember(date, repository, attempt) { mutableStateOf<Result<RoomDay?>?>(null) }
    LaunchedEffect(date, repository, attempt) {
        result = try { Result.success(repository?.roomDay(date.toString())) }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) { Result.failure(error) }
    }
    return RoomSchedule(result) { attempt++ }
}
