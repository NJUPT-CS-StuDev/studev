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

    @Test fun fullGuidanceWireSurvivesPersistedRoundTripAndNativeHandoff() {
        val old = Json.parseToJsonElement("""{
          "mode":"bike","geometry":[[118.9,32.1],[118.9001,32.1],[118.9001,32.1]],
          "geometry_offsets_m":[0,8,9],"distance_m":9,"duration_s":12,"via":"北门",
          "path":[{"position":[118.9,32.1],"level":0,"heightM":0},
                  {"position":[118.9001,32.1],"level":0,"heightM":0},
                  {"position":[118.9001,32.1],"level":1,"heightM":0,"building":"仙林/楼"}],
          "mode_change":{"geometry_index":1,"offset_m":8,"from":"bike","to":"walk","building":"仙林/楼","walk_to_entrance_m":0},
          "segments":[{"geometry_start":0,"geometry_end":1,"distance_m":8,"duration_s":5,
                       "edge":0,"name":null,"steps":false,"kind":"path","from_level":0,"to_level":0,"mode":"bike"},
                      {"geometry_start":1,"geometry_end":2,"distance_m":1,"duration_s":7,
                       "edge":1,"name":null,"steps":false,"kind":"door","from_level":0,"to_level":1,"mode":"walk"}],
          "maneuvers":[{
            "type":"depart","modifier":"ahead","position":[118.9,32.1],
            "bearing_before":0,"bearing_after":90,"offset_m":0,"distance_to_next_m":8,
            "way_name":null,"target_label":"北门","guidance_level":0,
            "choice":{"reference":"north","kind":"path","ordinal":1,"count":2,"forward":false},
            "following_actions":[{
              "kind":"turn","modifier":"right","offset_m":6,
              "choice":{"reference":"approach","kind":"path","ordinal":2,"count":2,"forward":false,"shared_mouth":true},
              "anchor":{"position":[118.9001,32.1],"level":0,"bearing_before":90,"bearing_after":0}
            }],
            "instruction":"从北门出发，从正北顺时针数第1条支路，走6 米到下一岔口，从左数第2条支路（按分开后的方位）"
          }],
          "future_contract":{"keep":[null,"原样保留",2]}
        }""").jsonObject
        val reply = WayfindProtocol.json.decodeFromJsonElement<RouteResponse>(
            buildJsonObject { put("routes", buildJsonArray { add(old) }) })
        val route = reply.routes.single()
        val step = route.maneuvers.single()
        assertEquals(0, step.guidance_level)
        assertEquals(1, step.choice!!.ordinal)
        assertEquals(2, step.following_actions.single().choice!!.ordinal)
        assertTrue(step.following_actions.single().choice!!.shared_mouth)
        assertEquals(90.0, step.following_actions.single().anchor!!.bearing_before, 0.0)
        assertEquals("walk", route.mode_change!!.to)
        assertEquals("bike", route.segments.first().mode)
        val saved = PersistedNavigationSession(route, "乙室", "bike", false, Endpoint.Target("仙林/楼"))
        val recovered = Json.decodeFromString<PersistedNavigationSession>(Json.encodeToString(PersistedNavigationSession.serializer(), saved))
        assertEquals(old, Json.parseToJsonElement(recovered.route.wire.toString()))
        assertEquals(old, Json.encodeToJsonElement(CampusRoute.serializer(), recovered.route))
        assertEquals(step.instruction, recovered.route.maneuvers.single().instruction)
    }

}
