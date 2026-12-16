package cn.studev.data

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import cn.studev.world.CalendarFile
import cn.studev.world.CampusLine
import cn.studev.world.CampusTools
import cn.studev.world.Courses
import cn.studev.world.Moment
import cn.studev.world.Task
import cn.studev.world.clock
import cn.studev.world.endsAt
import cn.studev.world.startsAt

internal fun packagedCalendar(): CalendarFile = dataJson.decodeFromString(
    checkNotNull(AcademicFactsTest::class.java.classLoader?.getResourceAsStream("data/calendar.json")).bufferedReader().use { it.readText() })

internal fun bundledRelease(): DataRelease = dataJson.decodeFromString(
    checkNotNull(AcademicFactsTest::class.java.classLoader?.getResourceAsStream("data/release.json")).bufferedReader().use { it.readText() })

class AcademicFactsTest {
    private inline fun <reified T> read(path: String): T = Json.decodeFromString(checkNotNull(javaClass.classLoader?.getResourceAsStream("data/$path")).bufferedReader().use { it.readText() })
    @Test fun guideIsACompleteTermScopedEditionForTilesAndTools() {
        val term = read<TeachingTerm>("teaching/${bundledRelease().teaching}/term.json")
        val now = Moment(java.time.LocalDate.parse(term.weeks.first().start), 0)
        val seed = packagedCalendar().guide
        assertThrows(IllegalArgumentException::class.java) { dataJson.decodeFromString<CalendarFile>("""{"terms":[]}""") }
        val guide = seed.copy(assistant = "核对提示", notices = mapOf(term.term to listOf("第一段", "第二段")),
            short_courses = mapOf("计算机组成原理" to "自定义简称"))
        fun line(edition: CampusGuide) = Courses.named(CampusLine(term, emptyList(), emptyList(), emptyList(),
            emptyList(), emptyMap(), null, guide = edition), emptyMap()).visible(listOf("lab"))
        val current = line(guide)
        assertEquals("自定义简称", current.short("计算机组成原理"))
        assertEquals("操作系统基础", current.short("操作系统基础"))
        val result = CampusTools.exams(current, now)
        assertEquals("核对提示", result.getValue("note").jsonPrimitive.content)
        assertEquals(listOf("第一段", "第二段"), result.getValue("notice").jsonArray.map { it.jsonPrimitive.content })
        val withdrawn = line(guide.copy(notices = emptyMap()))
        assertTrue(CampusTools.exams(withdrawn, now).getValue("notice").jsonArray.isEmpty())
        assertThrows(IllegalArgumentException::class.java) { guide.copy(notices = mapOf(term.term to emptyList())) }
        assertThrows(IllegalArgumentException::class.java) { guide.copy(notices = mapOf("2026-2028-1" to listOf("无效学年"))) }
        assertThrows(IllegalArgumentException::class.java) { guide.bulletin.copy(label = "说明\n链接") }
    }
    @Test fun toolExamEndAndTaskCompletionAreIndependent() {
        val release = bundledRelease()
        val term = read<TeachingTerm>("teaching/${release.teaching}/term.json")
        val exam = read<ClassExams>("exams/${release.exams}/classes/B240402.json").exams.first()
        val date = java.time.LocalDate.parse(exam.date)
        val end = clock(exam.end)
        val open = Task("a", "待办一", date = exam.date, start = 500, modified = "")
        val done = open.copy(id = "b", title = "待办二", done = "2026-12-15T09:00:00Z")
        val line = CampusLine(term, emptyList(), emptyList(), emptyList(), listOf(exam), emptyMap(), null,
            listOf(open, done), guide = packagedCalendar().guide)
        val events = CampusTools.timeline(line, exam.date, exam.date).single().jsonObject.getValue("events").jsonArray
            .map { it.jsonObject }
        assertFalse(events.single { "task" !in it }.containsKey("done"))
        for (task in listOf(open, done)) {
            val event = events.single { it["task"] == JsonPrimitive(task.id) }
            assertEquals(JsonPrimitive(task.done != null), event["done"])
        }
        for ((now, past) in listOf(Moment(date.minusDays(1), 1439) to false, Moment(date, end - 1) to false,
            Moment(date, end) to true, Moment(date.plusDays(1), 0) to true)) {
            val result = CampusTools.exams(line, now).getValue("exams").jsonArray.single().jsonObject
            assertEquals(JsonPrimitive(exam.date), result["date"])
            assertEquals(JsonPrimitive(past), result["ended"])
            assertFalse("done" in result)
        }
    }
    @Test fun calendarHelpIsOptionalButNeverMergedOrCoerced() {
        val edition = packagedCalendar()
        val raw = dataJson.encodeToJsonElement(CalendarFile.serializer(), edition).jsonObject
        fun decode(help: String?) = dataJson.decodeFromJsonElement<CalendarFile>(
            JsonObject(if (help == null) raw - "help" else raw + ("help" to Json.parseToJsonElement(help))))
        assertTrue(decode(null).help.isEmpty())
        assertTrue(decode("{}").help.isEmpty())
        assertEquals(mapOf("next2" to "更新📅"), decode("""{"next2":"更新📅"}""").help)
        listOf("null", "[]", """{"classHint":false}""", """{"a":null}""", """{"a":2}""", """{"a":[] }""",
            """{"a":"  "}""", """{"Oops":"错"}""", """{"a_b":"错"}""", """{"2x":"错"}""").forEach { input ->
            assertThrows(input, IllegalArgumentException::class.java) { decode(input) }
        }
        for (c in listOf('\u0000', '\n', '\u0085', '\u009f', '\ud800', '\udfff', '\u2028', '\u2029')) {
            assertThrows(IllegalArgumentException::class.java) { edition.copy(help = mapOf("title" to "上${c}下")) }
            assertThrows(IllegalArgumentException::class.java) { edition.guide.copy(title = "上${c}下") }
        }
    }
    @Test fun decodeTheActualSharedPackageAndCalendarOccurrences() {
        val release = bundledRelease()
        val term = read<TeachingTerm>("teaching/${release.teaching}/term.json")
        val periods = read<List<TeachingPeriod>>("teaching/${release.teaching}/periods.json")
        val schedule = read<ClassSchedule>("teaching/${release.teaching}/classes/B240402.json")
        // A class has no exam file until its exams are published.
        val exams = runCatching { read<ClassExams>("exams/${release.exams}/classes/B240402.json") }.getOrNull() ?: ClassExams(emptyList(), emptyList())
        val rooms = read<RoomIndex>("rooms/index.json")
        assertEquals("B240402", schedule.klass.id); assertTrue(rooms.rooms.isNotEmpty())
        val events = CampusLine(term, periods, schedule.meetings, emptyList(), exams.exams, emptyMap(), null, guide = packagedCalendar().guide).lessonsAndExams()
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
