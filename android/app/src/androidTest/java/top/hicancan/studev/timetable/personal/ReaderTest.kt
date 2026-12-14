package top.hicancan.studev.timetable.personal

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import top.hicancan.studev.data.AcademicRepository

/** The same native reader used after the document picker, with public rows from the packaged release. */
class ReaderTest {
    @Test fun verifiedAndChangedExamsAreDistinct() = runBlocking {
        val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
        val exams = repo.allExams().mapNotNull { it.seat() }
        if (repo.release.exams == null) return@runBlocking
        val entry = exams.groupingBy { it }.eachCount().entries.first { it.value == 1 }.key
        val original = Plan(exams = ExamsFile("2026-12-14T10:00:00Z", listOf(entry)))
        val result = repo.project(original)
        assertEquals(1, result.matched.size)
        assertEquals(entry, result.exams.single().seat())
        assertTrue(result.exams.single().review == null)
        val changed = entry.copy(location = entry.location + "（教学楼调整）")
        val conflict = repo.project(Plan(exams = ExamsFile("2026-12-14T11:00:00Z", listOf(changed))))
        assertTrue(conflict.matched.isEmpty())
        assertEquals("different", conflict.exams.single().review?.reason)
        assertEquals(changed, conflict.exams.single().seat())
    }

    @Test fun catalogueJoinsNeverInventAGroup() = runBlocking {
        val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
        val m = repo.meetings().first { it.weeks.isNotEmpty() && it.teachers.isNotEmpty() }
        val row = Lesson(m.course.name, m.campus.orEmpty(), m.location.orEmpty(),
            m.teachers.joinToString("、") { it.name }, m.weekday, m.periods, m.weeks)
        val changed = row.copy(location = row.location + "（教学楼调整）")
        val result = repo.project(Plan(courses = CoursesFile("2026-12-14T10:00:00Z", listOf(row, changed))))
        assertEquals(2, result.meetings.size)
        assertTrue(result.meetings.any { it.location == changed.location && it.teaching_class.id.startsWith("personal/") })
    }
}
