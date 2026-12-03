package top.hicancan.studev.navigation

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import top.hicancan.studev.map.anchor

class WayfindProtocolTest {
    @Test fun exactGraphContractAndAuthoredRoomsOnly() {
        val graph = """{"format":"wayfind-graph/2","room_targets":["仙林/教4-208"],"nodes":[]}"""
        assertEquals(setOf("仙林/教4-208"),WayfindProtocol.roomTargets(graph))
        assertTrue(WayfindProtocol.roomTargets("""{"format":"wayfind-graph/2"}""").isEmpty())
        assertThrows(IllegalArgumentException::class.java) {
            WayfindProtocol.roomTargets("""{"format":"wayfind-graph/1"}""")
        }
    }

    @Test fun locationRequestsAlwaysCarryTheKnownLevel() {
        val at = listOf(118.9,32.1)
        val to = Endpoint.Target("仙林/教4-208")
        val ground = WayfindProtocol.json.parseToJsonElement(WayfindProtocol.request(RouteRequest(Endpoint.Position(at),to)))
        assertEquals(0,ground.jsonObject.getValue("origin").jsonObject.getValue("level").jsonPrimitive.int)
        val basement = WayfindProtocol.json.parseToJsonElement(WayfindProtocol.request(RouteRequest(Endpoint.Position(at,-1),to)))
        assertEquals(-1,basement.jsonObject.getValue("origin").jsonObject.getValue("level").jsonPrimitive.int)
    }

    @Test fun pathPreservesCoincidentFloorsForTheRendererAndPlayback() {
        val decoded = WayfindProtocol.json.decodeFromString<CampusRoute>("""{
          "mode":"walk","geometry":[[118.9,32.1],[118.9,32.1],[118.9001,32.1]],
          "geometry_offsets_m":[0,8,18],"distance_m":18,"duration_s":20,"via":"楼梯","segments":[],"maneuvers":[],
          "path":[{"position":[118.9,32.1],"level":-1,"heightM":-2,"building":"仙林/楼"},
                  {"position":[118.9,32.1],"level":2,"heightM":6,"building":"仙林/楼"},
                  {"position":[118.9001,32.1],"level":2,"heightM":6,"building":"仙林/楼"}]
        }""")
        assertEquals(listOf(-1,2,2),decoded.path.map { it.level })
        assertEquals(-2.0,decoded.path[0].anchor().heightM!!,0.0)
        assertEquals(6.0,decoded.path[1].anchor().heightM!!,0.0)
        assertNull(decoded.path[0].copy(level=0).anchor().heightM)
        assertEquals(-1,RouteSimulator(decoded).sample(1.0,1,jitter=false).level)
        assertEquals(2,RouteSimulator(decoded).sample(9.0,2,jitter=false).level)
        assertEquals("仙林/楼",decoded.floorAt(7.0,2)?.building)
        assertNull(decoded.floorAt(7.0,0))
        val roundTrip = WayfindProtocol.json.decodeFromString<CampusRoute>(WayfindProtocol.json.encodeToString(CampusRoute.serializer(),decoded))
        assertEquals(decoded,roundTrip)
    }
}
