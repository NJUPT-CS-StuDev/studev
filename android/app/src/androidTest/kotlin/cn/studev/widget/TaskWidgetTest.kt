package cn.studev.widget

import androidx.test.platform.app.InstrumentationRegistry
import cn.studev.data.AcademicRepository
import cn.studev.world.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate

class TaskWidgetTest {
    @Test fun weekendDeadlineRefreshesAtTheExactMinuteAndWorksWithoutSchoolData() = runBlocking {
        val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
        val saturday = LocalDate.parse("2027-01-02")
        val now = Moment(saturday, 29)
        val saved = Task("one", "交资料", due = TaskDeadline(saturday.toString(), 30), modified = "1")
        val later = saved.copy(date = saturday.toString(), start = 70, end = 100)
        val deleted = later.copy(id = "deleted", deleted = true)
        val line = CampusLine(repo.term(), repo.periods(), emptyList(), emptyList(), emptyList(),
            emptyMap(), null, listOf(saved, deleted), guide = repo.guide)
        val data = published(line, emptyList(), now, "week", "system", CampusLine.LAYER_ORDER, null)
        assertTrue(data.getValue("week").jsonArray.any { it.jsonObject.getValue("label").jsonPrimitive.content == "六·截1" })
        assertEquals(listOf("交资料 00:30"), data.getValue("due").jsonArray.map { it.jsonPrimitive.content })
        val cutoff = Moment(saturday, 30)
        assertEquals(cutoff, Glance.nextChange(line, now))
        assertEquals(cutoff, Glance.nextChange(null, now, listOf(later)))
        assertEquals(Moment(saturday.plusDays(1), 0), Glance.nextChange(null, cutoff, listOf(saved)))
        val shown = taskGroups(listOf(later), now).single().jsonObject.getValue("items").jsonArray.single().jsonObject
        assertTrue(shown.getValue("when").jsonPrimitive.content.endsWith("00:30"))
        assertFalse(shown.getValue("late").jsonPrimitive.boolean)
        val after = taskGroups(listOf(later), cutoff).single().jsonObject.getValue("items").jsonArray.single().jsonObject
        assertTrue(after.getValue("late").jsonPrimitive.boolean)
        val removed = listOf(saved.copy(done = "2"), deleted, saved.copy(id = "sub", parent = "one"))
        assertTrue(taskGroups(removed, cutoff).isEmpty())
        for (task in removed) assertNull(taskToComplete(removed, task.id))
        assertEquals(saved, taskToComplete(listOf(saved), saved.id))
    }

    @Test fun onlySavedOpenTopLevelTasksAppearEvenWhenTheScheduleLayerIsHidden() = runBlocking {
        val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
        val exams = repo.exams("B240402")
        val date = exams.minOf { it.date }
        val now = Moment(LocalDate.parse(date), 0)
        val saved = Task("one", "归还资料", date = date, modified = "")
        val line = CampusLine(repo.term(), repo.periods(), repo.schedule("B240402"), repo.labs("B240402"), exams,
            emptyMap(), null, listOf(saved, saved.copy(id = "sub", parent = saved.id), saved.copy(id = "done", done = date)),
            guide = repo.guide)
        assertTrue(Suggestions.suggest(line, now.date, emptyList()).isNotEmpty())
        for (hidden in listOf(emptyList(), listOf("task"))) {
            val json = published(line, hidden, now, "day", "system", CampusLine.LAYER_ORDER, null)
            val items = json.getValue("tasks").jsonArray.flatMap { it.jsonObject.getValue("items").jsonArray }
            assertEquals(listOf(saved.id), items.map { it.jsonObject.getValue("id").jsonPrimitive.content })
            assertTrue(line.on(now.date).any { it.kind == "exam" })
        }
    }
}
