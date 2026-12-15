package cn.studev.device

import cn.studev.data.ScheduleSource
import cn.studev.me.PersonalSettings
import cn.studev.timetable.personal.Plan
import cn.studev.world.CalendarTerm
import cn.studev.world.Courses
import cn.studev.world.LineEvent
import cn.studev.world.MorningRun
import java.security.MessageDigest

/** A missing public feed does not authorize deleting previously synced entries
 * from that feed. An explicit removal or a new owner, term or class does. */
class PhoneFacts(val terms: List<CalendarTerm>, val run: MorningRun?, val term: String,
    val plan: Plan, val missing: Set<ScheduleSource>)

class CalendarScope(settings: PersonalSettings, private val facts: PhoneFacts) {
    private val edits = settings.timetableEdits(facts.term)
    private val scope = MessageDigest.getInstance("SHA-256").digest(
        listOf(settings.owner.orEmpty(), facts.term, settings.klass.orEmpty()).joinToString("\u0000").encodeToByteArray()
    ).take(12).joinToString("") { "%02x".format(it) }
    private val retain = buildSet {
        if (ScheduleSource.Courses in facts.missing && facts.plan.courses == null) add("course")
        if (ScheduleSource.Exams in facts.missing && facts.plan.exams?.at == null) add("exam")
        if (ScheduleSource.Labs in facts.missing) add("lab")
        if (ScheduleSource.Calendar in facts.missing) add("off")
        if (ScheduleSource.Added in facts.missing) edits.added.forEach { add("added/$it") }
    }
    fun id(origin: String, key: String) = "$scope|$origin|$key"
    fun keep(key: String) = key.startsWith("$scope|") && key.substringAfter('|').substringBefore('|') in retain

    fun identify(event: LineEvent): LineEvent {
        val group = event.meeting?.teaching_class?.id
        val origin = when {
            event.kind == "lab" -> "lab"
            event.kind == "exam" -> if (event.exam?.id?.startsWith("personal/exam/") == true) "personal" else "exam"
            group != null && Courses.isCustom(group) -> "custom"
            group != null && group in edits.added -> "added/$group"
            facts.plan.courses != null -> "personal"
            else -> "course"
        }
        return event.copy(id = id(origin, event.id))
    }
}
