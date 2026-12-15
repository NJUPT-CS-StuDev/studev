package cn.studev.device

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import cn.studev.me.CampusSettings
import cn.studev.me.PersonalSettings
import cn.studev.world.LineEvent

/** The foreground and maintenance worker share one mutation queue. Read opt-ins after
 * acquiring it, so a stale worker cannot recreate a calendar after the user opts out. */
object DeviceSchedule {
    private val mutations = Mutex()
    suspend fun tasksOnly(context: Context) = mutations.withLock {
        cn.studev.account.Accounts.get(context).current()
        LessonReminders.syncTasks(context, cn.studev.me.TaskStore.live(cn.studev.me.TaskStore(context).all.value))
    }
    suspend fun update(context: Context, events: List<LineEvent>, expectedClass: String?, expectedSettings: PersonalSettings, facts: PhoneFacts): Int? = mutations.withLock {
        val tasks = cn.studev.me.TaskStore.live(cn.studev.me.TaskStore(context).all.value)
        val settings = CampusSettings(context).state.value
        if (settings.owner == null || settings.owner != expectedSettings.owner || settings.klass != expectedClass) return@withLock null
        if (settings.timetable != expectedSettings.timetable || settings.examAttendance != expectedSettings.examAttendance) return@withLock null
        if (cn.studev.timetable.personal.PlanStore(context, facts.term).read().plan != facts.plan) return@withLock null
        val scope = CalendarScope(settings, facts)
        val rows = events.map(scope::identify)
        LessonReminders.sync(context, rows, tasks, settings.reminders, settings.leadMinutes, scope)
        if (TimetableCalendar.permitted(context)) TimetableCalendar.sync(context, rows, facts, scope, settings, tasks) else null
    }
}
