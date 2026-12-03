package top.hicancan.studev.navigation

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.security.MessageDigest
import kotlin.math.abs
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Headless parity check: uses the actual asset, generated binding and production route/session path. */
@RunWith(AndroidJUnit4::class)
class WayfindNativeParityTest {
    @Test fun officialWebsiteGuidanceMatchesNative() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        assumeTrue("Run with the pinned website parity fixture", InstrumentationRegistry.getArguments()
            .getString("wayfindParity") == "1")
        val app = instrumentation.targetContext
        val fixtureBytes = app.filesDir.resolve("wayfind-parity-fixture.json").readBytes()
        assertEquals("b94a5dce1bc3e0136d5411801a609e2117fbdb885cc7971bebfbb0eac0872cb0", digest(fixtureBytes))
        val graph = app.assets.open("data/space/仙林/network.json").use { it.readBytes() }
        assertEquals("7be80c4a035a4d9e24dfe360575edb7a8ccc80520747666035ce2ed47a4bd525", digest(graph))
        val fixture = Json.parseToJsonElement(fixtureBytes.decodeToString()).jsonObject
        assertEquals("studev-wayfind-native-parity/1", fixture["schema"]!!.jsonPrimitive.content)
        assertEquals("7ce90f74384601faa9fc795f259f06726821d6bea793055b9744f743c0804222",
            fixture["officialWayfind"]!!.jsonObject["wasmSha"]!!.jsonPrimitive.content)
        var fixed = 0
        var bikeCases = 0
        var cards = 0
        var fixes = 0
        var messages = 0

        Wayfind(graph.decodeToString()).use { adapter ->
            for (line in fixture["rows"]!!.jsonArray) {
                val row = line.jsonObject
                val id = row["id"]!!.jsonPrimitive.content
                val fixedCase = when (row["purpose"]!!.jsonPrimitive.content) {
                    "fixed17" -> true.also { fixed++ }
                    "mixed-bike" -> false.also { bikeCases++ }
                    else -> error("$id: unexpected test group")
                }
                val requestWire = row["request"]!!
                val request = WayfindProtocol.json.decodeFromJsonElement<RouteRequest>(requestWire)
                verify(requestWire, Json.parseToJsonElement(WayfindProtocol.request(request)), "$id.request")
                val response = adapter.route(request)
                val expected = row["routes"]!!.jsonArray
                assertEquals("$id alternatives", expected.size, response.size)
                for ((alternative, route) in response.withIndex()) {
                    val reference = expected[alternative].jsonObject
                    verify(reference["route"]!!, route.wire, "$id.route[$alternative]")
                    for (step in route.maneuvers) {
                        assertEquals("$id planner literal", step.instruction, visibleRouteText(step.instruction))
                        if (fixedCase) cards++
                    }
                    val saved = PersistedNavigationSession(route, "目的地", request.mode, request.avoid_steps, request.destination)
                    val replay = Json.decodeFromString<PersistedNavigationSession>(
                        Json.encodeToString(PersistedNavigationSession.serializer(), saved))
                    verify(route.wire, replay.route.wire, "$id.persisted", exactNumbers = true)
                    val changes = mutableListOf<JsonObject>()
                    adapter.navigate(replay.route).use { navigation ->
                        var previous: JsonObject? = null
                        for ((i, frame) in reference["fixes"]!!.jsonArray.withIndex()) {
                            val p = frame.jsonArray
                            val fix = NavFix(p[0].jsonPrimitive.double, p[1].jsonPrimitive.double, p[3].jsonPrimitive.double,
                                p[4].jsonPrimitive.doubleOrNull, p[5].jsonPrimitive.long, level = p[2].jsonPrimitive.int)
                            val current = navigation.update(fix)
                            for (voice in current.voice_prompts) assertEquals("$id speech literal", voice.text, visibleRouteText(voice.text))
                            if (fixedCase) {
                                fixes++
                                messages += current.voice_prompts.size
                            }
                            val next = project(current)
                            if (previous != next) {
                                previous = next
                                changes.add(buildJsonObject { put("i", i); next.forEach { (key, value) -> put(key, value) } })
                            }
                        }
                    }
                    verify(reference["changes"]!!, JsonArray(changes), "$id.live[$alternative]")
                }
            }
        }
        assertEquals(listOf(17, 2, 162, 5430, 150), listOf(fixed, bikeCases, cards, fixes, messages))
        Log.i("WayfindNativeParity", "$fixed exact cases, $cards cards, $fixes fixes, $messages live messages; $bikeCases separate bike cases.")
    }

    private fun project(update: NavigationUpdate): JsonObject = buildJsonObject {
        put("mode", update.active_mode?.let(::JsonPrimitive) ?: JsonNull)
        put("level", update.matched_level)
        put("off_route", update.off_route)
        put("arrived", update.arrived)
        put("current", step(update.current.maneuver))
        put("next", update.next?.maneuver?.let(::step) ?: JsonNull)
        put("voice", Json.encodeToJsonElement(update.voice_prompts))
    }

    private fun step(maneuver: Maneuver): JsonObject = buildJsonObject {
        put("type", maneuver.type)
        put("modifier", maneuver.modifier)
        put("instruction", maneuver.instruction)
        put("choice", maneuver.choice?.let { Json.encodeToJsonElement(it) } ?: JsonNull)
        put("guidance_level", maneuver.guidance_level?.let(::JsonPrimitive) ?: JsonNull)
        put("target_label", maneuver.target_label?.let(::JsonPrimitive) ?: JsonNull)
        put("following_actions", buildJsonArray {
            for (action in maneuver.following_actions) {
                val encoded = Json.encodeToJsonElement(action).jsonObject
                add(buildJsonObject {
                    encoded.forEach { (key, value) -> put(key, value) }
                    // These nullable, non-omitted keys are in the Rust wire format.
                    if ("way_name" !in encoded) put("way_name", JsonNull)
                    if ("landmark" !in encoded) put("landmark", JsonNull)
                })
            }
        })
    }

    private fun verify(reference: JsonElement, actual: JsonElement, path: String, exactNumbers: Boolean = false) {
        if (reference is JsonObject && actual is JsonObject) {
            assertEquals("$path fields", reference.keys, actual.keys)
            reference.forEach { (key, value) -> verify(value, actual.getValue(key), "$path.$key", exactNumbers) }
            return
        }
        if (reference is JsonArray && actual is JsonArray) {
            assertEquals("$path length", reference.size, actual.size)
            reference.indices.forEach { verify(reference[it], actual[it], "$path[$it]", exactNumbers) }
            return
        }
        if (reference is JsonPrimitive && actual is JsonPrimitive && !reference.isString && !actual.isString) {
            if (exactNumbers) {
                // The JSON writer may reformat a number (e.g. e-8 to E-8), but persistence
                // must not round it or change the type, strings, fields or any array order.
                val a = reference.content.toBigDecimalOrNull()
                val b = actual.content.toBigDecimalOrNull()
                if (a != null && b != null) {
                    if (a.compareTo(b) == 0) return
                    fail("$path: expected exact decimal ${reference.content}, actual ${actual.content}")
                }
            } else {
                val a = reference.doubleOrNull
                val b = actual.doubleOrNull
                if (a != null && b != null && a.isFinite() && b.isFinite()) {
                    // Very short graph edges amplify round-off in the native/WASM azimuth.
                    val bearing = path.endsWith(".bearing_before") || path.endsWith(".bearing_after")
                    val difference = abs(a - b)
                    val delta = if (bearing && a >= 0 && a < 360 && b >= 0 && b < 360)
                        minOf(difference, 360 - difference) else difference
                    if (delta <= (if (bearing) 1e-5 else 1e-8)) return
                    fail("$path: expected $a, actual $b")
                }
            }
        }
        assertEquals(path, reference, actual)
    }

    private fun digest(input: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(input).joinToString("") { "%02x".format(it) }
}
