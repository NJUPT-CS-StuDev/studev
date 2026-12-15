package cn.studev.world

import kotlinx.serialization.Serializable
import java.util.Locale

@Serializable data class EventPreference(val avoid: String? = null, val layer: Long? = null)

/** Planning attitude and display order are independent; neither changes attendance or reminders. */
object Schedule {
    fun key(event: LineEvent, term: String, series: Boolean = false): String {
        if (event.task != null) return "task:${event.id}"
        var id = event.id
        if (series) {
            val code = event.meeting?.course?.code ?: event.lab?.course?.code ?: event.exam?.course?.code
            val name = event.meeting?.course?.name ?: event.lab?.course?.name ?: event.exam?.course?.name
            id = event.lab?.let(Labs::courseKey) ?: code?.trim()?.uppercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: event.meeting?.teaching_class?.id ?: name?.trim() ?: event.kind
        }
        return "$term:${event.kind}:${if (series) "course:" else ""}$id"
    }
    fun defaultAvoid(event: LineEvent) = if (event.task?.done != null) "allow" else if (event.kind == "exam" || event.kind == "task") "must" else "prefer"
    fun preference(event: LineEvent, term: String, preferences: Map<String, EventPreference>): EventPreference {
        val course = preferences[key(event, term, true)]
        val sitting = preferences[key(event, term)]
        return EventPreference(sitting?.avoid ?: course?.avoid ?: defaultAvoid(event), sitting?.layer ?: 0L)
    }

    fun change(event: LineEvent, term: String, saved: Map<String, EventPreference>, series: Boolean,
               edit: (EventPreference) -> EventPreference): Map<String, EventPreference> = saved.toMutableMap().apply {
        fun write(id: String, value: EventPreference) {
            if (value.avoid == null && value.layer == null) remove(id) else put(id, value)
        }
        val target = key(event, term, series)
        write(target, edit(saved[target] ?: EventPreference()))
        val one = key(event, term)
        if (series && one != target) saved[one]?.let { write(one, it.copy(avoid = null)) }
    }
}
