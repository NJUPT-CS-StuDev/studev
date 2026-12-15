package top.hicancan.studev.device

import android.content.Context
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import top.hicancan.studev.me.CampusSettings
import top.hicancan.studev.me.PersonalSettings
import top.hicancan.studev.world.LineEvent

/** The foreground and maintenance worker share one mutation queue. Read opt-ins after
 * acquiring it, so a stale worker cannot recreate a calendar after the user opts out. */
object DeviceSchedule {
    private val mutations = Mutex()
    suspend fun tasksOnly(context: Context) = mutations.withLock {
        top.hicancan.studev.account.Accounts.get(context).current()
        LessonReminders.syncTasks(context, top.hicancan.studev.me.TaskStore.live(top.hicancan.studev.me.TaskStore(context).all.value))
    }
    suspend fun update(context: Context, events: List<LineEvent>, expectedClass: String?, expectedSettings: PersonalSettings, facts: PhoneFacts = PhoneFacts()): Int? = mutations.withLock {
        val tasks = top.hicancan.studev.me.TaskStore.live(top.hicancan.studev.me.TaskStore(context).all.value)
        val settings = CampusSettings(context).state.value
        if (settings.owner == null || settings.owner != expectedSettings.owner || settings.klass != expectedClass) return@withLock null
        if (settings.timetable != expectedSettings.timetable || settings.examAttendance != expectedSettings.examAttendance) return@withLock null
        LessonReminders.sync(context, events, tasks, settings.reminders, settings.leadMinutes)
        if (TimetableCalendar.permitted(context)) TimetableCalendar.sync(context, events, facts, settings, tasks) else null
    }
}
