package cn.studev.device

import org.junit.Assert.*
import org.junit.Test
import cn.studev.world.LineEvent
import cn.studev.world.Task
import cn.studev.world.TaskDeadline
import java.time.Instant
import java.time.LocalDate

class ReminderTimesTest {
    private val start = Instant.parse("2026-10-30T00:00:00Z")
    private fun event(id: String, exam: Boolean = false) = LineEvent(if (exam) "exam" else "class", id, LocalDate.parse("2026-10-30"), "算法", "算法", 8 * 60, 9 * 60 + 40, "教3-601", emptyList())
    @Test fun lessonsAndExamsUseTheSameLeadAndStableIdentity() {
        val plans = ReminderTimes.plans(listOf(event("lesson"), event("exam", true), event("lesson")), 15, start.minusSeconds(3600))
        assertEquals(2, plans.size); assertEquals(start.minusSeconds(900), plans.first().at); assertTrue(plans.last().title.startsWith("考试"))
        assertEquals(plans, ReminderTimes.plans(listOf(event("lesson"), event("exam", true)), 15, start.minusSeconds(3600)))
    }
    @Test fun neverSchedulesPastOrAlreadyDueReminders() {
        assertTrue(ReminderTimes.plans(listOf(event("lesson")), 15, start).isEmpty())
        assertTrue(ReminderTimes.plans(listOf(event("lesson")), 15, start.minusSeconds(900)).isEmpty())
        assertEquals(1, ReminderTimes.plans(listOf(event("lesson")), 15, start.minusSeconds(901)).size)
    }
    @Test fun changedLeadReplacesTheSameEvent() {
        assertEquals("lesson", ReminderTimes.plans(listOf(event("lesson")), 30, start.minusSeconds(3600)).single().id)
        assertEquals(start.minusSeconds(1800), ReminderTimes.plans(listOf(event("lesson")), 30, start.minusSeconds(3600)).single().at)
    }
    @Test fun zeroLeadSurvivesARefreshWithinTheMinuteAndATimeEditChangesDeliveryIdentity() {
        val saved = Task("r", "实验报告", date = "2026-10-30", start = 480, remind = listOf(0, 0),
            due = TaskDeadline("2026-10-30", 510, listOf(0)), modified = "1")
        val plans = ReminderTimes.taskPlans(listOf(saved), start)
        assertEquals(listOf(start, start.plusSeconds(1_800)), plans.map { it.at })
        assertEquals(plans, ReminderTimes.taskPlans(listOf(saved), start.plusMillis(59_999)))
        assertEquals(plans.drop(1), ReminderTimes.taskPlans(listOf(saved), start.plusSeconds(60)))
        assertEquals(plans.drop(1), ReminderTimes.taskPlans(listOf(saved), start.plusSeconds(1_800)))
        assertTrue(ReminderTimes.taskPlans(listOf(saved), start.plusSeconds(1_860)).isEmpty())
        val moved = ReminderTimes.taskPlans(listOf(saved.copy(start = 490)), start)
        assertNotEquals(plans.first().id, moved.first().id)
        assertEquals(plans.last().id, moved.last().id)
        assertEquals(plans.map { it.id }, ReminderTimes.taskPlans(listOf(saved.copy(title = "重命名")), Instant.MIN).map { it.id })
        assertTrue(ReminderTimes.taskPlans(listOf(saved.copy(done = "2"), saved.copy(deleted = true), saved.copy(parent = "a")), start).isEmpty())
    }
    @Test fun midnightDueCanAlertTheEveningBeforeAndAtZeroMinutesAfterRestoration() {
        val midnight = Instant.parse("2026-12-31T16:00:00Z")
        val open = Task("cross", "复习", due = TaskDeadline("2027-01-01", 0, listOf(15, 0, 0)), modified = "1")
        val plans = ReminderTimes.taskPlans(listOf(open), midnight.minusSeconds(901))
        assertEquals(listOf(midnight.minusSeconds(900), midnight), plans.map { it.at })
        assertTrue(plans.all { it.start == midnight })
        assertEquals(plans.takeLast(1), ReminderTimes.taskPlans(listOf(open), midnight.plusSeconds(20)))
        assertTrue(ReminderTimes.taskPlans(listOf(open), midnight.plusSeconds(60)).isEmpty())
        assertTrue(ReminderTimes.taskPlans(listOf(open.copy(done = "2")), midnight).isEmpty())
        assertEquals(plans, ReminderTimes.taskPlans(listOf(open.copy(done = null)), midnight.minusSeconds(901)))
        val undated = open.copy(due = null)
        assertTrue(ReminderTimes.taskPlans(listOf(undated), Instant.MIN).isEmpty())
        assertTrue(ReminderTimes.plans(listOf(event("task").copy(kind = "task", task = open)), 15, Instant.MIN).isEmpty())
    }

    @Test fun schedulerChoosesExactlyOneDeliveryMechanism() {
        assertEquals(ReminderScheduleMode.ExactAlarm, ReminderTimes.mode(true))
        assertEquals(ReminderScheduleMode.WorkManager, ReminderTimes.mode(false))
    }
}
