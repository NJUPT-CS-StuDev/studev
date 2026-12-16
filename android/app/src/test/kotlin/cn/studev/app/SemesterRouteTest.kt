package cn.studev.app

import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Test

class SemesterRouteTest {
    @Test fun backRestoresTheSameObjectViewAndDay() {
        val date = LocalDate.parse("2026-12-15")
        val spring = LocalDate.parse("2027-02-22")
        val route = Route()
        route.day = date
        route.selectTerm(spring)
        route.scale = "exam"
        route.timetable("class", "another", "term", spring)
        assertFalse(route.canReturnToTerm)
        route.selectTerm(date)
        assertTrue(route.canReturnToTerm)
        route.returnToTerm()
        assertEquals("class", route.whoType)
        assertEquals("term", route.scale)
        assertEquals(spring, route.day)
        assertFalse(route.canReturnToTerm)
        route.myTimetable()
        assertEquals("me", route.whoType)
        assertEquals("exam", route.scale)
        assertTrue(route.canReturnToTerm)
        route.returnToTerm()
        assertEquals("week", route.scale)
        assertEquals(date, route.day)
        assertFalse(route.canReturnToTerm)
    }
}
