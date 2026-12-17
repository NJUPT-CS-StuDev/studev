package cn.studev.app

import android.app.Application
import androidx.lifecycle.viewModelScope
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.Assert.*
import org.junit.Test
import cn.studev.me.CampusSettings

class TimetableStartupTest {
    @Test fun normalLaunchOpensTheWeekAndExplicitLinksKeepTheirDestination() {
        val route = Route()
        assertEquals("timetable", route.tab)
        assertEquals("week", route.scale)
        assertNull(route.day)
        val site = cn.studev.BuildConfig.SITE_ORIGIN
        for (scale in listOf("day", "exam", "list", "term")) {
            assertTrue(route.open("/?scale=$scale", site))
            assertEquals(scale, route.scale)
            route.timetable("class", "B240402")
            route.myTimetable()
            assertEquals(scale, route.scale)
            assertTrue(route.open("/", site))
            assertEquals("week", route.scale)
        }
        assertTrue(route.open("/map/", site))
        assertEquals("map", route.tab)
    }

    @Test fun firstReadyStateIncludesTheSavedClassAndSurvivesRefresh() = runBlocking {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
        cn.studev.account.Accounts.get(app).current()
        val settings = CampusSettings(app)
        val original = settings.state.value
        settings.update(adopt = true) { it.copy(klass = "B240402") }
        try {
            withContext(Dispatchers.Main) {
                val model = CampusModel(app)
                try {
                    val first = withTimeout(45_000) { model.state.first { !it.busy } }
                    assertNull(first.error)
                    assertNotNull(first.term)
                    assertTrue(first.selected.published.isNotEmpty())
                    assertTrue(first.readyFor(model.settings.state.value))
                    assertFalse(first.readyFor(model.settings.state.value.copy(owner = "different")))
                    assertFalse(first.readyFor(model.settings.state.value.copy(klass = "B240401")))
                    model.reloadPersonal()
                    val refreshing = model.state.value
                    assertFalse(refreshing.busy)
                    assertEquals(first.selected, refreshing.selected)
                    assertEquals(first.selected.plan.labs, refreshing.selected.plan.labs)
                    model.chooseClass("B240401")
                    assertTrue(model.state.value.busy)
                    assertTrue(model.state.value.selected.published.isEmpty())
                    val other = withTimeout(45_000) { model.state.first { !it.busy } }
                    assertNull(other.error)
                    assertTrue(other.readyFor(model.settings.state.value))
                    assertEquals("B240401", other.loadedClass)
                    assertTrue(other.selected.published.isNotEmpty())
                    assertTrue(other.selected.published.all { "B240401" in it.classes })
                    assertTrue(other.selected.reference.all { "B240401" in it.classes })
                } finally {
                    model.viewModelScope.cancel()
                }
            }
        } finally {
            settings.update(adopt = true) { original }
        }
    }
}
