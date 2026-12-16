package cn.studev.world

import java.time.LocalDate
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

/** Only confirmed suggestions become tasks. The source date has no scheduling semantics. */
@Serializable data class TaskSuggestion(val key: String, val title: String, val course: String, val eventDate: String) {
    fun toTask(id: String) = Task(id, title, course = course, modified = "")
}

object Suggestions {
    fun suggest(line: CampusLine, today: LocalDate, setAside: Collection<String>): List<TaskSuggestion> =
        runSchedule(buildJsonObject {
            put("kind", "suggestions")
            put("today", today.toString())
            putJsonArray("events") {
                for (exam in line.exams) if (!exam.skipped) addJsonObject {
                    put("kind", "exam")
                    put("id", exam.id)
                    put("date", exam.date)
                    put("start", exam.start)
                    put("name", line.short(exam.course.name))
                    put("course", Courses.linked(exam.course.code, exam.course.name, line.meetings))
                }
                for (lab in line.labs) addJsonObject {
                    put("kind", "lab")
                    put("id", lab.id)
                    put("date", lab.date)
                    put("start", lab.start)
                    put("name", lab.project)
                    put("course", Courses.linked(lab, line.meetings))
                }
            }
            putJsonArray("titles") { line.tasks.forEach { if (it.deleted != true) add(it.title) } }
            putJsonArray("setAside") { setAside.forEach { add(it) } }
        }.toString())
}
