package cn.studev.world

import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.ai.Assistant
import cn.studev.ai.Situation
import cn.studev.ai.Steps
import cn.studev.data.AcademicRepository
import cn.studev.device.ReminderTimes
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class TaskToolTest {
    @Test fun acceptedReviewStillMatchesItsExamAfterPublishingANewCaption() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val repo = AcademicRepository.bundled(context).stored
        repo.calendar()
        val exam = repo.exams("B240402").first { !it.skipped }
        val today = LocalDate.parse(exam.date).minusDays(1)
        val term = repo.term()
        val periods = repo.periods()
        fun line(short: String, tasks: List<Task> = emptyList()) =
            CampusLine(term, periods, emptyList(), emptyList(), listOf(exam), emptyMap(), null, tasks = tasks,
                guide = repo.guide.copy(short_courses = mapOf(Names.course(exam.course.name) to short)))
        val original = Suggestions.suggest(line("旧简称"), today, emptyList()).single()
        val renamed = line("新简称", listOf(original.toTask("confirmed")))
        val changed = Suggestions.suggest(renamed, today, emptyList()).single()
        assertNotEquals(original.title, changed.title)
        assertEquals(original.key, changed.key)
        assertTrue(Suggestions.suggest(renamed, today, listOf(original.key)).isEmpty())
    }

    @Test fun labSuggestionCannotScheduleOrRemindUntilDeliberatelyPlanned() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val repo = AcademicRepository.bundled(context).stored
        repo.calendar()
        val klass = "B240402"
        val lab = repo.labs(klass).minBy { it.date }
        val day = LocalDate.parse(lab.date)
        val term = repo.term()
        val periods = repo.periods()
        val meetings = repo.schedule(klass)
        val before = day.atStartOfDay(CampusDay.zone).toInstant()
        fun line(tasks: List<Task> = emptyList(), choices: LabChoices = LabChoices()) =
            CampusLine(term, periods, meetings, Labs.attending(listOf(lab), choices), emptyList(),
                emptyMap(), null, tasks = tasks, guide = repo.guide)
        var current = line()
        val idea = Suggestions.suggest(current, day, emptyList()).single()
        assertEquals("lab:${lab.id}", idea.key)
        assertEquals(lab.date, idea.eventDate)
        assertTrue(Suggestions.suggest(current, day, listOf(idea.key)).isEmpty())
        assertTrue(Suggestions.suggest(line(choices = LabChoices(skip = listOf(lab.id))), day, emptyList()).isEmpty())
        assertTrue(Suggestions.suggest(line(choices = LabChoices(drop = listOf(Labs.courseKey(lab)))), day, emptyList()).isEmpty())
        val realEvents = current.lessonsAndExams()
        val alerts = ReminderTimes.plans(realEvents, 15, before)
        assertTrue(alerts.any { it.id == lab.id })
        val range = buildJsonObject { put("from", lab.date); put("to", lab.date) }
        val slots = JsonObject(range + ("minutes" to JsonPrimitive(30)))
        val now = Moment(day, 0)
        val free = CampusTools.slots(current, slots, now)
        val tools = CampusTools(context, { repo }, { current }, { current.tasks },
            { error("unexpected memory") }, { error("unexpected write") })
        tools.use {
            tools.definitions = Assistant.load(context).toolsFor(Situation(1, klass, "仙林", null))
            val empty = buildJsonObject {}
            assertEquals(JsonArray(emptyList()), tools.execute("list_tasks", empty))
            val timeline = tools.execute("timeline", range)
            assertFalse(timeline.toString().contains(idea.title))
            val saved = idea.toTask("report")
            current = line(listOf(saved))
            assertEquals(Json.encodeToJsonElement(listOf(saved)), tools.execute("list_tasks", empty))
            assertTrue(Suggestions.suggest(current, day, emptyList()).isEmpty())
            assertTrue(ReminderTimes.taskPlans(current.tasks, before).isEmpty())
            assertEquals(alerts, ReminderTimes.plans(current.lessonsAndExams(), 15, before))
            assertEquals(timeline, tools.execute("timeline", range))
            assertEquals(free, CampusTools.slots(current, slots, now))
            val planned = saved.copy(date = lab.date, start = 1200, end = 1230, remind = listOf(0))
            current = line(listOf(planned))
            val at = before.plusSeconds(1200 * 60L)
            assertEquals(at, ReminderTimes.taskPlans(current.tasks, at).single().at)
            fun event() = CampusTools.timeline(current, lab.date, lab.date).single().jsonObject
                .getValue("events").jsonArray.map { it.jsonObject }.single { "task" in it }
            assertEquals(JsonPrimitive(false), event()["done"])
            current = line(listOf(planned.copy(done = "v2")))
            assertEquals(JsonPrimitive(true), event()["done"])
            assertTrue(ReminderTimes.taskPlans(current.tasks, at).isEmpty())
            assertEquals(free, CampusTools.slots(current, slots, now))
        }
    }

    @Test fun listingAndDraftingWorkWithoutAnyScheduleOrClass() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val assistant = Assistant.load(context)
        val noClass = Situation(null, null, "仙林", null)
        val task = Task("a", "我自己添加的待办", modified = "v1")
        val saved = listOf(task, task.copy(id = "b", parent = "a"), task.copy(id = "c", done = "v2"),
            task.copy(id = "d", deleted = true))
        val drafts = mutableListOf<TaskProposal>()
        val tools = CampusTools(context, { error("unexpected repository access") }, { error("unexpected timetable access") },
            { saved }, { error("unexpected memory access") }, { drafts.add(it) })
        tools.use {
            val empty = buildJsonObject {}
            val args = buildJsonObject { put("id", "a"); put("title", "修改标题") }
            tools.definitions = assistant.toolsFor(noClass, setOf("list_tasks", "propose_task"))
            assertTrue(runCatching { tools.execute("list_tasks", empty) }.isFailure)
            assertTrue(runCatching { tools.execute("propose_task", args) }.isFailure)
            tools.definitions = assistant.toolsFor(noClass)
            val result = tools.execute("list_tasks", empty)
            assertEquals(Json.encodeToJsonElement(saved.take(3)), result)
            val call = listOf(Steps.Call("1", "list_tasks", "{}"))
            assertEquals("1 项未完成", Steps.of(call, mapOf("1" to result)).single().detail)
            assertEquals("", Steps.of(call, emptyMap()).single().detail)
            assertEquals("未授权", Steps.of(call, mapOf("1" to buildJsonObject { put("error", "未授权") })).single().detail)
            assertTrue(runCatching { tools.execute("propose_task", empty) }.isFailure)
            assertTrue(runCatching { tools.execute("propose_task", buildJsonObject { put("id", "d"); put("title", "不应恢复") }) }.isFailure)
            val proposal = tools.execute("propose_task", args, "edit").jsonObject
            assertEquals("awaiting_user_confirmation", proposal.getValue("state").jsonPrimitive.content)
            assertEquals("v1", drafts.single().expected)
            assertEquals("edit", drafts.single().call)
            assertEquals(task.copy(title = "修改标题"), drafts.single().task)
            tools.execute("propose_task", buildJsonObject { put("title", "下周五带书") }, "create")
            assertNull(drafts.last().task.date)
            assertNull(drafts.last().task.due)
            tools.execute("propose_task", buildJsonObject {
                put("title", "实验报告"); put("date", "2026-12-31"); put("start", 1435)
                put("due_date", "2027-01-01"); put("due_time", 0)
            }, "midnight")
            assertEquals(TaskDeadline("2027-01-01", 0), drafts.last().task.due)
            assertEquals(result, tools.execute("list_tasks", empty))
            assertTrue(cn.studev.widget.taskGroups(saved, Moment(LocalDate.parse("2026-12-31"), 0)).isEmpty())
        }
    }
}
