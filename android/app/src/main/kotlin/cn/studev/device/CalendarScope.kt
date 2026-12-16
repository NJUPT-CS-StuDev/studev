package cn.studev.device

import cn.studev.data.ScheduleSource
import cn.studev.me.PersonalSettings
import cn.studev.timetable.ExamAttendance
import cn.studev.timetable.personal.Plan
import cn.studev.world.CalendarTerm
import cn.studev.world.Courses
import cn.studev.world.Labs
import cn.studev.world.LineEvent
import cn.studev.world.MorningRun
import java.security.MessageDigest

/** A missing public feed does not authorize deleting previously synced entries
 * from that feed. An explicit removal or a new owner, term or class does. */
class PhoneFacts(val terms: List<CalendarTerm>, val run: MorningRun?, val term: String,
    val plan: Plan, val missing: Set<ScheduleSource>)

class CalendarScope(settings: PersonalSettings, private val facts: PhoneFacts) {
    private val edits = settings.timetableEdits(facts.term)
    private val klass = settings.klass
    private val scope = token(listOf(settings.owner.orEmpty(), facts.term, klass.orEmpty()).joinToString("\u0000"))
    private val examChoices = settings.examChoices(facts.term, klass)
    private val labs = settings.labs
    private val excluded = (labs.off + labs.drop).mapTo(HashSet(), ::token)
    private val extra = labs.classes.mapTo(HashSet(), ::token)
    private fun token(value: String) = MessageDigest.getInstance("SHA-256").digest(value.encodeToByteArray())
        .take(12).joinToString("") { "%02x".format(it) }
    private val retain = buildSet {
        if (ScheduleSource.Courses in facts.missing && facts.plan.courses == null) add("course")
        if (ScheduleSource.Exams in facts.missing && facts.plan.exams?.at == null) add("exam")
        if (ScheduleSource.Labs in facts.missing) add("lab")
        if (ScheduleSource.Calendar in facts.missing) add("off")
        if (ScheduleSource.Added in facts.missing) edits.added.forEach { add("added/$it") }
    }
    fun id(origin: String, key: String) = "$scope|$origin|$key"
    fun keep(key: String): Boolean {
        val parts = key.split('|')
        if (parts.size < 3 || parts[0] != scope || parts[1] !in retain) return false
        return when (parts[1]) {
            "exam" -> examChoices[parts[2]] != false
            "lab" -> parts[2] !in labs.skip && parts.getOrNull(3) !in excluded && parts.getOrNull(4) !in excluded &&
                (parts.size <= 5 || parts.drop(5).any { it in extra })
            else -> true
        }
    }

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
        // A feed can disappear between writing a sitting and deselecting it. Persist
        // only the matching keys needed to apply those explicit choices offline.
        val key = when {
            origin == "exam" && event.exam != null -> ExamAttendance.key(event.exam) + "|" + event.id
            event.lab != null -> with(event.lab) {
                val sources = if (klass in classes) emptyList() else classes.filter { it in labs.classes }.sorted()
                (listOf(event.id, token(Labs.sheet(this)), token(Labs.courseKey(this))) + sources.map(::token))
                    .joinToString("|")
            }
            else -> event.id
        }
        return event.copy(id = id(origin, key))
    }
}
