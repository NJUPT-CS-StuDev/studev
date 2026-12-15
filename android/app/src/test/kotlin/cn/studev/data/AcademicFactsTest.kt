package cn.studev.data

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import cn.studev.world.CampusLine
import cn.studev.world.endsAt
import cn.studev.world.startsAt

class AcademicFactsTest {
    private inline fun <reified T> read(path: String): T = Json.decodeFromString(checkNotNull(javaClass.classLoader?.getResourceAsStream("data/$path")).bufferedReader().use { it.readText() })
    private fun bundledRelease(): DataRelease = dataJson.decodeFromString(checkNotNull(javaClass.classLoader?.getResourceAsStream("data/release.json")).bufferedReader().use { it.readText() })
    @Test fun decodeTheActualSharedPackageAndCalendarOccurrences() {
        val release = bundledRelease()
        val term = read<TeachingTerm>("teaching/${release.teaching}/term.json")
        val periods = read<List<TeachingPeriod>>("teaching/${release.teaching}/periods.json")
        val schedule = read<ClassSchedule>("teaching/${release.teaching}/classes/B240402.json")
        // A class has no exam file until its exams are published.
        val exams = runCatching { read<ClassExams>("exams/${release.exams}/classes/B240402.json") }.getOrNull() ?: ClassExams(emptyList(), emptyList())
        val rooms = read<RoomIndex>("rooms/index.json")
        assertEquals("B240402", schedule.klass.id); assertTrue(rooms.rooms.isNotEmpty())
        val events = CampusLine(term, periods, schedule.meetings, emptyList(), exams.exams, emptyMap(), null).lessonsAndExams()
        assertEquals(schedule.meetings.sumOf { it.weeks.size } + exams.exams.size, events.size)
        events.forEach { assertTrue(it.endsAt > it.startsAt) }
        val first = schedule.meetings.first()
        val occurrence = events.first { it.id.startsWith("${first.id}@") }
        assertEquals(first.weekday, occurrence.date.dayOfWeek.value)
        assertEquals(first.room, occurrence.room)
    }
    @Test fun classIndexUsesTheSameRowsAsThePublishedShards() = kotlinx.coroutines.runBlocking {
        val release = bundledRelease()
        val rows = ClassRows { checkNotNull(javaClass.classLoader?.getResourceAsStream("data/$it")) }
        val klass = "B240402"
        val entities = read<AgentEntityFile>("entities/agent.json").items
        val calendar = read<JsonObject>("calendar.json").getValue("terms").jsonArray
        val terms = calendar.mapNotNull { it.jsonObject["schedule"]?.jsonObject?.get("teaching")?.jsonPrimitive?.content }
        for (id in terms.ifEmpty { listOf(release.teaching) }) {
            val term = "teaching/$id"
            if (read<TeachingTerm>("$term/term.json").observed_at == null) continue
            val own = read<ClassSchedule>("$term/classes/$klass.json")
            assertEquals(own.meetings, rows.read<TeachingMeeting>("$term/meetings", klass))
            val groups = own.meetings.map { it.teaching_class.id }.toSet()
            assertEquals(entities.filter { it.id in groups }, rows.read<AgentEntity>("entities/agent", "$id/$klass"))
            assertTrue(rows.read<TeachingMeeting>("$term/meetings", "").isEmpty())
        }
        release.labs?.let {
            val expected = read<List<Lab>>("labs/$it/labs.json").filter { record -> klass in record.classes }
            assertEquals(expected, rows.read<Lab>("labs/$it/labs", klass))
        }
        release.exams?.let {
            val path = "exams/$it"
            val ids = read<ExamIndex>("$path/index.json").classes
            for (id in ids.take(2) + ids.filter { name -> name == klass } + ids.takeLast(2)) {
                val source = read<ClassExams>("$path/classes/$id.json")
                assertEquals(source.exams, rows.read<Exam>("$path/exams", id))
                assertEquals(source.changes, rows.read<ExamChange>("$path/changes", id))
            }
        }
        Unit
    }
    @Test fun discoverThePublishedReleaseWithoutDependingOnJavaScriptBundles() {
        val release = bundledRelease()
        val manifest = Json.encodeToJsonElement(release).jsonObject.toMutableMap()
        assertEquals(release, AcademicRepository.releaseFromManifest(JsonObject(manifest).toString()))
        assertNull(AcademicRepository.releaseFromManifest("{}"))
        val next = release.copy(version = "v5-release-fixture", base = "/data/v5-release-fixture")
        assertEquals(next, AcademicRepository.releaseFromManifest(Json.encodeToString(next)))
        manifest["base"] = JsonPrimitive("https://other.invalid/data")
        assertNull(AcademicRepository.releaseFromManifest(JsonObject(manifest).toString()))
    }
    @Test fun decodeOnlyCoursePlansFromTheActualMixedInformationFile() {
        val file = read<InformationEntityFile>("entities/information.json")
        assertTrue(file.items.any { it["subtype"]?.jsonPrimitive?.content == "information:opening-hours" })
        val plans = file.items.filter { it["subtype"]?.jsonPrimitive?.content == "information:course-plan" }
            .map { Json.decodeFromJsonElement<CoursePlan>(it) }
        assertTrue(plans.isNotEmpty())
        assertTrue(plans.filter { it.source?.startsWith("teaching/") == true }.all { it.teaching_class_ids.isNotEmpty() })
        assertTrue(plans.all { it.teaching_class_ids.isNotEmpty() || it.plans.isNotEmpty() })
        assertTrue(plans.any { plan -> plan.plans.any { it["college"]?.jsonPrimitive?.content == "计算机学院" && it["grade"]?.jsonPrimitive?.content == "2025" } })
    }
    @Test fun decodeEveryPublishedClassExamAndItsChangesStrictly() {
        val release = bundledRelease()
        val index = read<ExamIndex>("exams/${release.exams}/index.json")
        var changes = 0
        for (klass in index.classes) {
            val record = read<ClassExams>("exams/${release.exams}/classes/$klass.json")
            assertTrue(record.exams.all { klass in it.classes })
            assertTrue(record.changes.all { it.klass == klass })
            changes += record.changes.size
        }
        assertTrue("The released exam history must exercise changed classes", changes > 0)
    }
    @Test fun v5IsolatedFromTheGlobalApplicationMetadata() {
        assertEquals("https://data.example/campus-release-v5.json", campusReleaseEntry("https://data.example/"))
        assertTrue(hasV5Address("v5-test", "https://data.example/space/v5-map"))
        assertFalse(hasV5Address("v5-test", "/space/map-legacy"))
        assertFalse(hasV5Address("test", "/space/v5-map"))

        assertTrue(ReleaseFormats(SEARCH_FORMAT,"njupt-twin/2","wayfind-graph/2").supportsNativeV5())
        assertFalse(ReleaseFormats(SEARCH_FORMAT,"njupt-twin/2","wayfind-graph/1").supportsNativeV5())
        assertFalse(ReleaseFormats(SEARCH_FORMAT,"","wayfind-graph/2").supportsNativeV5())
        assertFalse(ReleaseFormats("","njupt-twin/2","wayfind-graph/2").supportsNativeV5())
        val actual = bundledRelease()
        assertNull(AcademicRepository.releaseFromManifest(dataJson.encodeToString(DataRelease.serializer(),
            actual.copy(knowledge_base = "/knowledge/old-campus"))))
        assertNull(AcademicRepository.releaseFromManifest(dataJson.encodeToString(DataRelease.serializer(),
            actual.copy(search_stable_base = "/search/old-campus"))))
        assertNull(AcademicRepository.releaseFromManifest(dataJson.encodeToString(DataRelease.serializer(),
            actual.copy(formats = actual.formats.copy(twin = "njupt-twin/1")))))

    }
}
