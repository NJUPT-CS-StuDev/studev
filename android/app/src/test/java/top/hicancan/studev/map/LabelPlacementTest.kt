package top.hicancan.studev.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LabelPlacementTest {
    // v5-r20261210230631643, 2026-12-12 14:00 China (period 6), room index + that day's occupancy.
    // Projected with twinview 549717f, in model order: bounds centre, building base + model height.
    // Android's opening pose: (118.92563893076925, 32.11054917692307), z15.75, bearing -24°, pitch 52°.
    private val totals = listOf(33, 62, 54, 37)
    private val atTwo = listOf(33, 61, 53, 34)

    @Test fun repeatedEntityCannotReplaceTheModelAnchorOrCreateASecondTapTarget() {
        val roof = LabelInfo("仙林/教3", "教3", doubleArrayOf(118.9250728, 32.1107707), 18.5, 14.5, 0, true, false)
        val alias = LabelInfo(roof.id, roof.text, doubleArrayOf(118.92503893, 32.11074918), 0.0, 15.1, 1, false, true)
        val gate = LabelInfo("gate", "门", doubleArrayOf(118.9, 32.1), 0.0, 15.6, 2, false, true)
        val labels = listOf(roof, alias, gate).inPlacementOrder()
        assertEquals(listOf(roof, gate), labels)
        // The watched anchor map is keyed by id. Last-write-wins must never choose the alias.
        assertEquals(roof, labels.associateBy { it.id }[roof.id])
    }

    @Test fun narrowDesktopViewportAtAndroidZoom() = verify(600, 880, listOf(
        253.500f to 501.094f, 235.867f to 448.562f, 268.157f to 405.861f, 298.053f to 366.764f,
    ))

    @Test fun phoneViewportAtAndroidZoom() = verify(411, 740, listOf(
        158.301f to 432.012f, 141.039f to 378.606f, 173.744f to 335.955f, 203.572f to 297.489f,
    ))

    private fun verify(width: Int, height: Int, projected: List<Pair<Float, Float>>) {
        val ids = (1..4).map { "仙林/教$it" }
        for (density in listOf(1f, 1.5f, 2.625f, 3f)) {
            for (counts in listOf(null, atTwo, listOf(0, 9, 10, 1), totals, null)) {
                val rooms = counts?.let { ids.zip(it.zip(totals)).toMap() }
                val frame = LabelPlacement((width * density).toInt(), (height * density).toInt(), density, rooms)
                for ((i, id) in ids.withIndex()) {
                    val x = projected[i].first * density
                    val y = projected[i].second * density
                    val card = frame.place(id, id.substringAfter('/'), true, x, y)
                    assertEquals(id, LabelPlacement.Card(x.toInt(), y.toInt(), counts?.get(i)), card)
                }
            }
        }
    }

    @Test fun labelWithNoCountReservesTheSameSpaceAsOneWithTwoDigits() {
        for (counts in listOf(null, mapOf("a" to (61 to 62)))) {
            val frame = LabelPlacement(600, 880, 1f, counts)
            assertEquals(LabelPlacement.Card(250, 300, counts?.get("a")?.first), frame.place("a", "楼甲", true, 250f, 300f))
            assertNull(frame.place("b", "楼乙", true, 310f, 300f))
            assertEquals(LabelPlacement.Card(316, 300, null), frame.place("c", "广场", false, 316f, 300f))
        }
    }
}
