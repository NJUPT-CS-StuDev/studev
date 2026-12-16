package cn.studev.timetable.personal

import android.webkit.MimeTypeMap
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import cn.studev.data.AcademicRepository
import cn.studev.me.PersonalSettings

/** The same native reader used after the document picker, with public rows from the packaged release. */
class ReaderTest {
    @Test fun examPickerAcceptsBothExcelDownloadNames() {
        val types = personalFileTypes(exams = true)
        for (name in listOf("考试信息.xlsx", "考试信息.xlsx.xls")) {
            val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.'))
            assertTrue(name, mime != null && mime in types)
        }
        assertArrayEquals(arrayOf("application/pdf"), personalFileTypes(exams = false))
    }

    @Test fun verifiedAndChangedExamsAreDistinct() = runBlocking {
        val repo = AcademicRepository.bundled(InstrumentationRegistry.getInstrumentation().targetContext)
        val exams = repo.allExams().mapNotNull { it.seat() }
        if (repo.release.exams == null) return@runBlocking
        val entry = exams.groupingBy { it }.eachCount().entries.first { it.value == 1 }.key
        val original = Plan(exams = ExamPlan("2026-12-14T10:00:00Z", listOf(entry)))
        val result = repo.project(original)
        assertEquals(1, result.matched.size)
        assertEquals(entry, result.exams.single().seat())
        assertTrue(result.exams.single().review == null)
        val changed = entry.copy(location = entry.location + "（教学楼调整）")
        val conflict = repo.project(Plan(exams = ExamPlan("2026-12-14T11:00:00Z", listOf(changed))))
        assertTrue(conflict.matched.isEmpty())
        assertEquals("different", conflict.exams.single().review?.reason)
        assertEquals(changed, conflict.exams.single().seat())

        val published = repo.meetings().take(1)
        val privateMeeting = published.single().copy(location = "仅供个人查看")
        val local = LocalPlan(Plan(exams = ExamPlan("2026-12-14T11:00:00Z", listOf(changed))))
        assertEquals(1, conflict.pending)
        val id = conflict.exams.single().id
        val hidden = attend(local.plan, conflict.exams, mapOf(id to false))
        val suppressed = repo.project(hidden)
        assertEquals(0, suppressed.pending)
        assertTrue(suppressed.exams.single().skipped)
        assertNull(suppressed.exams.single().review)
        assertNull(suppressed.exams.single().revisit)
        assertTrue(Selection(LocalPlan(hidden), suppressed).attending(PersonalSettings(), repo.release.teaching).isEmpty())
        val restored = attend(hidden, suppressed.exams, mapOf(id to true))
        assertEquals(conflict, repo.project(restored))
        assertNull(forgetExams(hidden).exams)
        val selection = Selection(local, conflict, published, listOf(privateMeeting), meetings = listOf(privateMeeting))
        val shared = selection.forAssistant(PersonalSettings(), repo.term(), emptyList())
        assertTrue(shared.plan.empty)
        assertTrue(shared.candidates.isEmpty())
        assertEquals(published, shared.meetings)
        assertEquals(changed, selection.candidates.single().seat())
        assertEquals(listOf(privateMeeting), selection.meetings)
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
