package cn.studev.timetable.personal

import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Test

class PlanEditsTest {
    private val term = "2026-2027-1"
    private val local = LocalPlan(Plan(last = mapOf("g" to End("2026-12-15", 3, "实验"))), owner = "a")

    @Test fun firstSyncNeverClearsAbsentFields() {
        assertEquals(buildJsonObject { put("term", term) }, LocalPlan(owner = "a").edits(term))
        assertEquals(setOf("last"), local.edits(term).getValue("changes").jsonObject.keys)
    }

    @Test fun conflictChoiceOnlyAffectsTheReviewedPart() {
        val saved = local.copy(revision = 2, pending = setOf("courses", "last"))
        val other = Remote(3, null, setOf("last"))
        assertEquals(3, saved.edits(term, other).getValue("revision").jsonPrimitive.int)
        assertEquals(buildJsonObject { put("courses", JsonNull) },
            saved.edits(term, other, keepMine = false).getValue("changes"))
        assertEquals(JsonNull, saved.edits(term, clear = true).getValue("changes"))
        assertEquals(2, saved.edits(term, clear = true).getValue("revision").jsonPrimitive.int)
    }
}
