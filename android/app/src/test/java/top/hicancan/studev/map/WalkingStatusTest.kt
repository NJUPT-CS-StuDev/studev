package top.hicancan.studev.map

import org.junit.Assert.*
import org.junit.Test

class WalkingStatusTest {
    @Test fun onlyNativeNearSupportSelectsAFloor() {
        val floor = """{"kind":"floor","building":"仙林/教1","level":2}"""
        fun walk(weight: Double, support: String) = mapJson.decodeFromString<WalkingStatus>(
            """{"firstPersonWeight":$weight,"eyeOverSupportM":1.6,"support":$support,"progress":{"phase":"passage","via":"stairs"}}"""
        )
        assertNull(walk(0.49, floor).floor())
        assertNull(walk(1.0, """{"kind":"outdoors"}""").floor())
        assertEquals(WalkingFloor("仙林/教1", 2), walk(1.0, floor).floor())
        assertEquals("stairs", walk(1.0, floor).progress.via)
    }

    @Test fun floorControlRequestsOneStepOnlyInItsSupportedBuilding() {
        val at = WalkingFloor("仙林/教1", 2)
        assertEquals(-1, at.directionTo("仙林/教1", 1))
        assertEquals(0, at.directionTo("仙林/教1", 2))
        assertEquals(1, at.directionTo("仙林/教1", 5))
        assertNull(at.directionTo("仙林/教3", 3))
    }
}
