package cn.studev.timetable.personal

import android.content.Context
import cn.studev.data.TeachingMeeting
import cn.studev.data.ScheduleSource
import cn.studev.data.dataJson
import cn.studev.timetable.CatalogCourse
import cn.studev.timetable.CourseCatalog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString

/** Only ids sync. Remember a complete public group at a time, so a changed
 * week or room replaces the earlier arrangement in one step. */
internal data class SelectedCourses(val groups: List<CatalogCourse>, val source: ScheduleSource?) {
    fun gaps(before: Set<ScheduleSource>): Set<ScheduleSource> {
        val rest = before - ScheduleSource.Added - ScheduleSource.Saved
        return source?.let { rest + it } ?: rest
    }
}

internal suspend fun selectedCourses(context: Context, owner: String, term: String, added: List<String>,
    catalog: List<CatalogCourse>): SelectedCourses = withContext(Dispatchers.IO) {
    val disk = context.getSharedPreferences("personal", Context.MODE_PRIVATE)
    val key = "selected:$owner:$term"
    val wanted = added.toMutableSet()
    val live = if (wanted.isEmpty()) emptyList() else catalog.filter { wanted.remove(CourseCatalog.catalogId(it)) }
    val before = disk.getString(key, null)
    val saved = if (wanted.isEmpty() || before == null) emptyList() else try {
        dataJson.decodeFromString<List<TeachingMeeting>>(before).groupBy { it.teaching_class.id }
            .filterKeys { wanted.remove(it) }.values.map { CatalogCourse(it) }
    } catch (_: IllegalArgumentException) { emptyList() }
    val groups = live + saved
    val next = groups.takeIf { it.isNotEmpty() }?.let { dataJson.encodeToString(it.flatMap { g -> g.meetings }) }
    if (next != before) disk.edit().putString(key, next).apply()
    SelectedCourses(groups, when {
        wanted.isNotEmpty() -> ScheduleSource.Added
        saved.isNotEmpty() -> ScheduleSource.Saved
        else -> null
    })
}
