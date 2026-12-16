package cn.studev.timetable

import androidx.compose.ui.unit.dp
import dev.linen.ui.TrackSpan
import java.io.File
import java.time.LocalDate
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import cn.studev.ai.toolName
import cn.studev.data.*
import cn.studev.map.Labels
import cn.studev.map.Recommendations
import cn.studev.world.*

/** Every expectation comes from scripts/parity/golden.json, written by the web code. */
class ParityTest {
    private val guide = cn.studev.data.packagedCalendar().guide
    private val json = Json { ignoreUnknownKeys = true }
    private val root = generateSequence(File(checkNotNull(System.getProperty("user.dir"))).canonicalFile) { it.parentFile }
        .first { File(it, "scripts/parity/golden.json").isFile }
    private val golden = json.parseToJsonElement(File(root, "scripts/parity/golden.json").readText()).jsonObject
    private val release = cn.studev.data.bundledRelease()
    private val campusFiles = File(root, "public" + release.base)
    private val term = json.decodeFromJsonElement<TeachingTerm>(golden.getValue("term"))
    private val periods = json.decodeFromJsonElement<List<TeachingPeriod>>(golden.getValue("periods"))
    private val holidays = CampusLine.holidays(json.decodeFromJsonElement<List<CalendarTerm>>(golden.getValue("calendar")))
    private val run = RunPlan(json.decodeFromJsonElement<MorningRun>(golden.getValue("run")), json.decodeFromJsonElement<List<String>>(golden.getValue("runDays")), 5)
    private val line = CampusLine(term, periods, json.decodeFromJsonElement(golden.getValue("schedules").jsonArray[0].jsonObject.getValue("meetings")), emptyList(), emptyList(), holidays, run, guide = guide)
    @Test fun shortLabelsShareOnlyTheFreeSpaceOnTheProjectedWeekAxis() {
        val axis = WeekAxis(periods)
        val extent = 540.dp
        fun y(time: String) = extent * axis[clock(time)]
        val morning = TrackSpan(y(run.rule.time.first()), y(run.rule.time.last()))
        val first = TrackSpan(y(periods.first().start), y(periods.first().end))
        val column = listOf(morning, first)
        val label = morning.label(22.dp, extent, column)
        assertTrue(morning.length < 14.dp)
        assertTrue(label.length >= 14.dp)
        assertTrue(label.start >= 0.dp && label.end <= (morning.end + first.start) / 2)
        assertTrue(label.end <= first.label(40.dp, extent, column).start)
        val adjacent = TrackSpan(morning.end, first.start)
        assertEquals(morning.end, morning.label(22.dp, extent, column + adjacent).end)
        val overlap = TrackSpan(morning.start, first.end)
        assertEquals(morning, morning.label(22.dp, extent, column + overlap))
    }
    @Test fun shortLabelsStayAtTheSameTimeWithAndWithoutAnEarlyClass() {
        val axis = WeekAxis(periods)
        for (extent in listOf(260.dp, 540.dp, 1200.dp)) {
            fun y(time: String) = extent * axis[clock(time)]
            val morning = TrackSpan(y(run.rule.time.first()), y(run.rule.time.last()))
            val first = TrackSpan(y(periods.first().start), y(periods.first().end))
            val lines = periods.map { y(it.start) }
            fun label(vararg others: TrackSpan) =
                morning.anchoredLabel(26.dp, extent, listOf(morning, *others), lines)
            val free = label()
            assertEquals(free, label(first))
            assertEquals((morning.start + morning.end).value, (free.start + free.end).value, .001f)
            assertTrue(free.start >= 0.dp && free.end <= (morning.end + first.start) / 2)
            assertEquals(morning, label(TrackSpan(morning.end, first.start)))
            assertEquals(morning, label(TrackSpan(morning.start, first.end)))
        }
    }
    @Test fun aCustomCourseKeepsItsOwnNameWhenAPublicCourseWithTheSameNameHasAnAlias() {
        val source = line.meetings.first()
        val custom = CustomCourse("independent-name", source.course.name, listOf(source.weekday), source.periods, source.weeks)
        val named = CampusLine(term, periods, listOf(source) + Courses.meetings(custom), emptyList(), emptyList(), holidays, null,
            names = mapOf(Courses.identity(source) to "PersonalAlias"), courseMeetings = listOf(source), guide = guide)
        val events = named.lessonsAndExams()
        assertEquals(source.course.name, events.first { it.meeting?.teaching_class?.id == "custom:${custom.id}" }.name)
        assertEquals("PersonalAlias", events.first { it.meeting?.id == source.id }.name)
    }
    @Test fun campusTimeMatchesAcrossMidnightAndDeviceDaylightSaving() {
        golden.getValue("campusTimes").jsonArray.forEach { item ->
            val test = item.jsonObject
            val at = CampusDay.now(java.time.Clock.fixed(java.time.Instant.parse(test.getValue("instant").jsonPrimitive.content), java.time.ZoneOffset.UTC))
            val expected = test.getValue("now").jsonObject
            assertEquals(expected.getValue("date").jsonPrimitive.content, at.toLocalDate().toString())
            assertEquals(expected.getValue("min").jsonPrimitive.int, at.hour * 60 + at.minute)
        }
    }
    @Test fun practiceDetailsMatchTheWeb() {
        golden.getValue("practice").jsonArray.forEach { value ->
            val row = value.jsonObject
            val item = json.decodeFromJsonElement<Practice>(row.getValue("item"))
            assertEquals(row.getValue("title").jsonPrimitive.content, Practices.name(item))
            assertEquals(json.decodeFromJsonElement<List<String>>(row.getValue("teachers")), Practices.teachers(item))
            assertEquals(row.getValue("course").jsonPrimitive.content, Practices.resources(item))
            row.getValue("progress").jsonArray.forEach { entry ->
                val progress = entry.jsonObject
                assertEquals(progress.getValue("text").jsonPrimitive.content,
                    Practices.progress(item.weeks, progress.getValue("week").jsonPrimitive.intOrNull))
            }
        }
    }

    @Test fun examHistoryMatchesClassImpactAndHistoricalDatePrecision() {
        val cases = golden.getValue("examHistory").jsonObject
        cases.getValue("comparisons").jsonArray.forEach { item -> val test = item.jsonObject; assertEquals(test.getValue("lines").jsonArray.map { it.jsonPrimitive.content }, Exams.changeLines(json.decodeFromJsonElement<ExamChange>(test.getValue("change")))) }
        cases.getValue("times").jsonArray.forEach { item -> val test = item.jsonObject; assertEquals(test.getValue("text").jsonPrimitive.content, Exams.time(test.getValue("value").jsonPrimitive.content)) }
        cases.getValue("classes").jsonArray.forEach { item ->
            val test = item.jsonObject
            val record = json.decodeFromJsonElement<ExamRecord>(test.getValue("record"))
            val groups = Exams.historyGroups(Exams.history(record))
            assertEquals(test.getValue("groups"), JsonArray(groups.map { group -> JsonArray(group.map { JsonPrimitive(it.id) }) }))
            val actual = JsonArray(Exams.history(record).map { version -> buildJsonObject {
                put("id", version.id); put("time", Exams.versionTime(version)); put("seen", Exams.versionSeen(version)); put("impact", Exams.impact(version.baseline, version.changes))
                put("changes", JsonArray(version.changes.map { change -> buildJsonObject {
                    put("course", change.course.name); put("kind", change.change); put("lines", JsonArray(Exams.changeLines(change).map(::JsonPrimitive)))
                } }))
            } })
            assertEquals(test.getValue("versions"), actual)
        }
    }
    @Test fun settingsSyncMatches() {
        val test = golden.getValue("settingsSync").jsonObject
        fun settings(value: JsonObject): cn.studev.me.PersonalSettings = value.entries.filter { it.key != "modified" }
            .fold(cn.studev.me.PersonalSettings()) { s, (key, part) -> cn.studev.me.CampusSettings.take(s, key, part) }
            .copy(modified = value["modified"]?.let { json.decodeFromJsonElement<Map<String, String>>(it) }.orEmpty())
        val initial = cn.studev.me.CampusSettings.initial(settings(test.getValue("original").jsonObject))
        assertEquals(test.getValue("initial"), cn.studev.me.Sync.partsOf(initial))
        assertEquals(test.getValue("merged"), cn.studev.me.Sync.mergeSettings(test.getValue("initial").jsonObject, test.getValue("theirs").jsonObject))
        assertEquals(settings(test.getValue("taken").jsonObject), cn.studev.me.Sync.taken(initial, test.getValue("merged").jsonObject))
    }
    @Test fun ownProviderAddressesMatch() {
        golden.getValue("assistant").jsonObject.getValue("addresses").jsonArray.forEach { item ->
            val test = item.jsonObject; val base = test.getValue("base").jsonPrimitive.content
            assertEquals(test.getValue("endpoint").jsonPrimitive.content, cn.studev.ai.Models.endpoint(base))
            assertEquals(test.getValue("invalid").jsonPrimitive.boolean, cn.studev.ai.Models.addressError(base) != null)
        }
    }
    private fun brief(event: LineEvent) = buildJsonObject {
        put("kind", event.kind); put("name", event.name); put("short", event.short); put("start", event.start); put("end", event.end); put("room", event.room)
    }
    @Test fun openingStatesMatch() {
        golden.getValue("hoursCases").jsonArray.forEach { case ->
            val row = case.jsonObject
            val hours = json.decodeFromJsonElement<OpeningHours>(row.getValue("hours"))
            assertEquals(row.toString(), row.getValue("state").jsonPrimitive.content, Recommendations.status(hours, row.getValue("day").jsonPrimitive.int, row.getValue("minute").jsonPrimitive.int).name.lowercase())
        }
    }
    @Test fun recommendationsMatch() {
        val places = json.decodeFromJsonElement<List<Place>>(golden.getValue("places"))
        val from = json.decodeFromJsonElement<List<Double>>(golden.getValue("from"))
        golden.getValue("recommend").jsonArray.forEach { case ->
            val row = case.jsonObject
            val got = Recommendations.of(places, row.getValue("day").jsonPrimitive.int, row.getValue("hour").jsonPrimitive.int * 60 + row.getValue("minute").jsonPrimitive.int, from)
            assertEquals(row.toString(), row.getValue("expected").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content to it.jsonObject.getValue("state").jsonPrimitive.content }, got.map { it.place.id to it.status.name.lowercase() })
        }
    }
    @Test fun labelsMatch() {
        val byId = json.decodeFromJsonElement<List<Place>>(golden.getValue("entities")).associateBy { it.id }
        fun rule(value: JsonElement) = (value as? JsonObject)?.let { Labels.Rule(it.getValue("minZoom").jsonPrimitive.double, it.getValue("priority").jsonPrimitive.int) }
        golden.getValue("labels").jsonArray.forEach { case ->
            val row = case.jsonObject; val place = byId.getValue(row.getValue("id").jsonPrimitive.content)
            assertEquals(row.toString(), rule(row.getValue("rule")), Labels.rule(place, byId))
            if (place.kind == "building") assertEquals(row.toString(), rule(row.getValue("teaching")), Labels.rule(place, byId, true))
        }
    }
    @Test fun attendanceDeadlineAndPlanningSemanticsMatch() {
        val s = golden.getValue("semantics").jsonObject
        val tasks = json.decodeFromJsonElement<List<Task>>(golden.getValue("tasks").jsonObject.getValue("list"))
        s.getValue("dueReminders").jsonArray.forEach { item ->
            val row = item.jsonObject
            val task = tasks.first { it.id == row.getValue("id").jsonPrimitive.content }
            val at = Tasks.reminderAt(task, row.getValue("remind").jsonPrimitive.int, "due")!!
            assertEquals(row.getValue("at").jsonObject.getValue("date").jsonPrimitive.content, at.first.toString())
            assertEquals(row.getValue("at").jsonObject.getValue("min").jsonPrimitive.int, at.second)
        }
        val labs = golden.getValue("labs").jsonObject
        val labList = json.decodeFromJsonElement<List<Lab>>(labs.getValue("labs"))
        s.getValue("frames").jsonArray.forEach { item ->
            val row = item.jsonObject
            val personal = CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), labList, listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, json.decodeFromJsonElement(row.getValue("tasks")), guide = guide)
            val frame = cn.studev.world.WeekFrame(personal.on(LocalDate.parse(s.getValue("scheduleDate").jsonPrimitive.content)), 0, true).bounds
            assertEquals(row.getValue("expected").jsonArray.map { it.jsonPrimitive.int }, listOf(frame.first, frame.second))
        }
        val hidden = golden.getValue("courses").jsonObject.getValue("hidden").jsonObject
        val hiddenLine = CampusLine(term, periods, json.decodeFromJsonElement(hidden.getValue("meetings")), labList, listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, names = json.decodeFromJsonElement(hidden.getValue("names")), courseMeetings = json.decodeFromJsonElement(labs.getValue("meetings")), guide = guide)
        val hiddenEvents = hiddenLine.on(LocalDate.parse(hidden.getValue("date").jsonPrimitive.content))
        assertEquals(hidden.getValue("events"), JsonArray(hiddenEvents.map { event -> JsonObject(brief(event) + mapOf("id" to JsonPrimitive(event.id), "lab" to (event.lab?.let { JsonPrimitive(it.id) } ?: JsonNull))) }))
        assertEquals(json.decodeFromJsonElement<Map<String, Int>>(hidden.getValue("tones")), CourseTones.of(hiddenLine))
        val at = s.getValue("now").jsonObject
        val now = Moment(LocalDate.parse(at.getValue("date").jsonPrimitive.content), at.getValue("min").jsonPrimitive.int)
        val req = s.getValue("request").jsonObject
        val request = SlotRequest(LocalDate.parse(req.getValue("from").jsonPrimitive.content), LocalDate.parse(req.getValue("to").jsonPrimitive.content), req.getValue("minutes").jsonPrimitive.int, req.getValue("earliest").jsonPrimitive.int, req.getValue("latest").jsonPrimitive.int)
        s.getValue("cases").jsonArray.forEach { item ->
            val row = item.jsonObject
            val preferences = json.decodeFromJsonElement<Map<String, EventPreference>>(row.getValue("preferences"))
            val personal = CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), json.decodeFromJsonElement(labs.getValue("labs")), listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, preferences = preferences, guide = guide)
            val events = personal.on(LocalDate.parse(s.getValue("scheduleDate").jsonPrimitive.content))
            assertEquals(row.getValue("events"), JsonArray(events.map { event -> buildJsonObject { put("id", event.id); put("avoid", event.avoid); put("layer", event.layer) } }))
            assertEquals(row.getValue("layers"), JsonArray(CampusLine.layers(events).map { buildJsonObject { put("id", it.event.id); put("under", it.under) } }))
            val slots = Planning.available(personal, request, now).take(4).map { slot -> buildJsonObject { put("date", slot.date.toString()); put("start", slot.start); put("end", slot.end); put("clashes", JsonArray(slot.clashes.map(::JsonPrimitive))); put("penalty", slot.penalty) } }
            assertEquals(row.getValue("slots"), JsonArray(slots))
        }
    }
    @Test fun aiToolsUseTheSameTimelinePlanningAndTaskProposalContract() {
        val s = golden.getValue("semantics").jsonObject
        val labs = golden.getValue("labs").jsonObject
        val taskLine = CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), json.decodeFromJsonElement(labs.getValue("labs")), listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, json.decodeFromJsonElement(golden.getValue("tasks").jsonObject.getValue("list")), guide = guide)
        assertEquals(s.getValue("toolTimeline"), CampusTools.timeline(taskLine, "2026-11-09", "2026-11-13"))
        assertEquals(s.getValue("toolSlots"), CampusTools.slots(taskLine, buildJsonObject { put("from", "2026-11-09"); put("to", "2026-11-09"); put("minutes", 30); put("task_id", "b") }, Moment(LocalDate.parse("2026-11-09"), 480)))
        s.getValue("proposals").jsonArray.forEach { item ->
            val row = item.jsonObject; val expected = row.getValue("expected").jsonObject
            val result = CampusTools.proposal(row.getValue("args").jsonObject, taskLine.tasks)
            val expectedTask = json.decodeFromJsonElement<Task>(JsonObject(expected.getValue("task").jsonObject + mapOf("id" to JsonPrimitive("proposal"), "modified" to JsonPrimitive("proposal"))))
            assertEquals(expectedTask, result.task.copy(id = "proposal", modified = "proposal"))
            assertEquals(expected["id"]?.jsonPrimitive?.content, result.id)
            assertEquals(expected["expected"]?.jsonPrimitive?.content, result.expected)
        }
    }
    @Test fun aGlanceShowsTheSameDayWeekTermDueTasksAndExams() {
        val labs = golden.getValue("labs").jsonObject
        val glance = golden.getValue("glance").jsonObject
        val line = CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), json.decodeFromJsonElement(labs.getValue("labs")), listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null,
            json.decodeFromJsonElement(golden.getValue("tasks").jsonObject.getValue("list")), guide = guide)
        fun ids(events: List<LineEvent>) = JsonArray(events.map { JsonPrimitive(it.id) })
        fun day(date: LocalDate, events: List<LineEvent>) = buildJsonObject { put("date", date.toString()); put("events", ids(events)) }
        glance.getValue("moments").jsonArray.forEach { item ->
            val test = item.jsonObject
            val at = test.getValue("now").jsonObject.let { Moment(LocalDate.parse(it.getValue("date").jsonPrimitive.content), it.getValue("min").jsonPrimitive.int) }
            val shown = Glance.day(line, at)
            assertEquals(test.getValue("day"), day(shown.date, shown.events))
            assertEquals(test.getValue("week"), JsonArray(Glance.week(line, at).map { day(it.date, it.events) }))
            assertEquals(test.getValue("due"), JsonArray(Glance.due(line.tasks, at).map { JsonPrimitive(it.id) }))
            assertEquals(test.getValue("exams"), JsonArray(Glance.exams(line, at).map { buildJsonObject { put("date", it.date.toString()); put("days", it.days); put("events", ids(it.events)) } }))
            val next = Glance.nextChange(line, at)
            assertEquals(test.getValue("next"), buildJsonObject { put("date", next.date.toString()); put("min", next.min) })
        }
        assertEquals(glance.getValue("term"), JsonArray(Glance.term(line).map { week -> buildJsonObject {
            put("week", week.week); put("start", week.start.toString())
            put("days", JsonArray(week.days.map { buildJsonObject { put("date", it.date.toString()); put("lessons", it.lessons); put("exam", it.exam); put("off", it.off) } }))
        } }))
    }
    @Test fun tasksStandOnTheLineAndAreGroupedOrderedAndRead() {
        val tasks = golden.getValue("tasks").jsonObject
        val labs = golden.getValue("labs").jsonObject
        val list = json.decodeFromJsonElement<List<Task>>(tasks.getValue("list"))
        val taskLine = CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), json.decodeFromJsonElement(labs.getValue("labs")), listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, list, guide = guide)
        fun taskBrief(event: LineEvent) = JsonObject(brief(event) + mapOf("id" to JsonPrimitive(event.id), "lab" to (event.lab?.let { JsonPrimitive(it.id) } ?: JsonNull)))
        tasks.getValue("days").jsonArray.forEach { item ->
            val day = item.jsonObject
            val date = LocalDate.parse(day.getValue("date").jsonPrimitive.content)
            assertEquals(day.getValue("events"), JsonArray(taskLine.on(date).map(::taskBrief)))
            assertEquals(day.getValue("due").jsonArray.map { it.jsonPrimitive.content }, taskLine.dueOn(date).map { it.id })
            assertEquals(day.getValue("layers"), JsonArray(CampusLine.layers(taskLine.on(date)).map { buildJsonObject { put("id", it.event.id); put("under", it.under) } }))
        }
        val at = tasks.getValue("now").jsonObject
        val now = Moment(LocalDate.parse(at.getValue("date").jsonPrimitive.content), at.getValue("min").jsonPrimitive.int)
        assertEquals(tasks.getValue("groups").jsonArray.map { it.jsonObject.getValue("group").jsonPrimitive.content }, list.map { Tasks.group(it, now) })
        assertEquals(tasks.getValue("order").jsonArray.map { it.jsonPrimitive.content }, list.sortedWith(Tasks.order).map { it.id })
        val reminders = list.flatMap { task -> task.remind.orEmpty().map { remind -> Tasks.reminderAt(task, remind)!!.let { (date, min) -> buildJsonObject { put("id", task.id); put("remind", remind); putJsonObject("at") { put("date", date.toString()); put("min", min) } } } } }
        assertEquals(tasks.getValue("reminders"), JsonArray(reminders))
        val manual = list.mapIndexed { at, task -> if (at == 2) task.copy(order = 1.0) else if (at == 3) task.copy(order = 0.0) else task }
        assertEquals(tasks.getValue("manual").jsonArray.map { it.jsonPrimitive.content }, manual.sortedWith(Tasks.order).map { it.id })
        tasks.getValue("moves").jsonArray.forEach { item ->
            val case = item.jsonObject
            val group = case.getValue("group").jsonPrimitive.content
            val shown = case.getValue("shown").jsonArray.map { id -> list.first { it.id == id.jsonPrimitive.content } }
            assertEquals(shown.map { it.id }, list.filter { it.parent == null && it.done == null && Tasks.group(it, now) == group }.sortedWith(Tasks.order).map { it.id })
            val moved = Tasks.move(list.first { it.id == case.getValue("id").jsonPrimitive.content }, group, case.getValue("index").jsonPrimitive.int, shown, now)
            assertEquals(case.toString(), case.getValue("changed").jsonArray.map { json.decodeFromJsonElement<Task>(JsonObject(it.jsonObject + ("modified" to JsonPrimitive("")))) }, moved.map { it.copy(modified = "") })
        }
        // The sun, within a billionth of a degree: each runtime's sine and arctangent may round the last bit differently.
        // Where the campus is, from the footprints of the same model the web read, within a billionth of a degree.
        val modelFile = checkNotNull(javaClass.classLoader?.getResourceAsStream("data/space/仙林/model.json"))
        val model = modelFile.bufferedReader().use {
            json.decodeFromString<cn.studev.map.CampusModel>(it.readText())
        }
        val frame = cn.studev.map.CampusFrame.of(model)
        val expected = golden.getValue("frame").jsonObject
        for ((name, got) in listOf("west" to frame.west, "south" to frame.south, "east" to frame.east, "north" to frame.north, "longitude" to frame.longitude, "latitude" to frame.latitude))
            assertEquals("campus frame $name", expected.getValue(name).jsonPrimitive.double, got, 1e-9)
        golden.getValue("sun").jsonArray.forEach { item ->
            val case = item.jsonObject
            val (altitude, azimuth) = cn.studev.map.Sun.at(LocalDate.parse(case.getValue("date").jsonPrimitive.content), case.getValue("min").jsonPrimitive.int, frame.longitude, frame.latitude)
            assertEquals(case.toString(), case.getValue("alt").jsonPrimitive.double, altitude, 1e-9)
            assertEquals(case.toString(), case.getValue("az").jsonPrimitive.double, azimuth, 1e-9)
        }
        tasks.getValue("nextLessons").jsonArray.forEach { item ->
            val case = item.jsonObject
            val at = case.getValue("now").jsonObject
            val next = taskLine.nextLesson(case.getValue("course").jsonPrimitive.content, Moment(LocalDate.parse(at.getValue("date").jsonPrimitive.content), at.getValue("min").jsonPrimitive.int))
            val expected = case.getValue("next")
            if (expected is JsonNull) assertEquals(case.toString(), null, next)
            else assertEquals(case.toString(), Triple(expected.jsonObject.getValue("date").jsonPrimitive.content, expected.jsonObject.getValue("start").jsonPrimitive.int, expected.jsonObject.getValue("id").jsonPrimitive.content), next?.let { Triple(it.date.toString(), it.start, it.id) })
        }
        tasks.getValue("suggestions").jsonArray.forEach { item ->
            val case = item.jsonObject
            val at = case.getValue("now").jsonObject
            val got = Suggestions.suggest(taskLine, LocalDate.parse(at.getValue("date").jsonPrimitive.content),
                case.getValue("setAside").jsonArray.map { it.jsonPrimitive.content })
            assertEquals(case.toString(), case.getValue("expected"), json.encodeToJsonElement(got))
            for (suggestion in got) {
                val saved = suggestion.toTask("manual")
                assertEquals(Task("manual", suggestion.title, course = suggestion.course, modified = ""), saved)
            }
        }
        tasks.getValue("buildings").jsonArray.forEach { item -> assertEquals(item.toString(), item.jsonObject.getValue("word").jsonPrimitive.content, buildingWord(item.jsonObject.getValue("said").jsonPrimitive.content)) }
        val sync = tasks.getValue("sync").jsonObject
        fun tasksOf(key: String) = json.decodeFromJsonElement<List<Task>>(sync.getValue(key))
        assertEquals(tasksOf("merged"), Tasks.merge(tasksOf("mine"), tasksOf("theirs")))
        sync.getValue("stamps").jsonArray.forEach { item -> assertEquals(item.jsonObject.getValue("stamp").jsonPrimitive.content, Tasks.stamp(java.time.Instant.parse(item.jsonObject.getValue("at").jsonPrimitive.content))) }
        val quickCourses = tasks.getValue("courses").jsonArray.map { item -> Tasks.QuickCourse(item.jsonObject.getValue("identity").jsonPrimitive.content, item.jsonObject.getValue("names").jsonArray.map { it.jsonPrimitive.content }) }
        tasks.getValue("parse").jsonArray.forEach { item ->
            val test = item.jsonObject
            val quick = Tasks.parse(test.getValue("input").jsonPrimitive.content, Moment(LocalDate.parse("2026-11-12"), 600), quickCourses)
            val expected = test.getValue("result").jsonObject
            assertEquals(test.toString(), expected.getValue("title").jsonPrimitive.content, quick.title)
            assertEquals(test.toString(), expected["date"]?.jsonPrimitive?.content, quick.date)
            assertEquals(test.toString(), expected["start"]?.jsonPrimitive?.int, quick.start)
            assertEquals(test.toString(), expected["due"]?.let { json.decodeFromJsonElement<TaskDeadline>(it) }, quick.due)
            assertEquals(test.toString(), expected["end"]?.jsonPrimitive?.int, quick.end)
            assertEquals(test.toString(), expected["priority"]?.jsonPrimitive?.int, quick.priority)
            assertEquals(test.toString(), expected["course"]?.jsonPrimitive?.content, quick.course)
            assertEquals(test.toString(), expected.getValue("marks").jsonArray.map { it.jsonArray[0].jsonPrimitive.int to it.jsonArray[1].jsonPrimitive.int }, quick.marks)
        }
    }
    @Test fun ownCoursesBecomeMeetingsAndOwnNamesFollowACourse() {
        val courses = golden.getValue("courses").jsonObject
        val labs = golden.getValue("labs").jsonObject
        val own = json.decodeFromJsonElement<CustomCourse>(courses.getValue("custom"))
        assertEquals(courses.getValue("meetings"), JsonArray(Courses.meetings(own).map { meeting -> buildJsonObject {
            put("id", meeting.id); put("teachingClass", meeting.teaching_class.id); put("name", meeting.course.name); put("weekday", meeting.weekday)
            put("periods", JsonArray(meeting.periods.map(::JsonPrimitive))); put("weeks", JsonArray(meeting.weeks.map(::JsonPrimitive))); put("room", meeting.room)
            put("teachers", JsonArray(meeting.teachers.map { JsonPrimitive(it.name) }))
        } }))
        val names = json.decodeFromJsonElement<Map<String, String>>(courses.getValue("names"))
        val named = Courses.named(CampusLine(term, periods, json.decodeFromJsonElement(labs.getValue("meetings")), json.decodeFromJsonElement(labs.getValue("labs")), listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, guide = guide), names)
        val expected = courses.getValue("renamed").jsonObject
        fun pairs(key: String) = expected.getValue(key).jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content to it.jsonObject.getValue("name").jsonPrimitive.content }
        assertEquals(pairs("meetings"), named.meetings.map { it.id to (Courses.personalName(it.course.code, it.course.name, named.meetings, names) ?: it.course.name) })
        assertEquals(pairs("labs"), named.labs.map { it.id to (Courses.personalName(it.course.code, it.course.name, named.meetings, names) ?: it.course.name) })
        assertEquals(pairs("exams"), named.exams.map { it.id to (Courses.personalName(it.course.code, it.course.name, named.meetings, names) ?: it.course.name) })
        courses.getValue("weeks").jsonArray.forEach { item ->
            val test = item.jsonObject
            assertEquals(test.toString(), (test.getValue("weeks") as? JsonArray)?.map { it.jsonPrimitive.int }, Courses.parseWeeks(test.getValue("text").jsonPrimitive.content, 18))
        }
    }
    @Test fun labsTakeTheirPlaceAmongLessonsAndExams() {
        val labs = golden.getValue("labs").jsonObject
        val meetings = json.decodeFromJsonElement<List<TeachingMeeting>>(labs.getValue("meetings"))
        val classLabs = json.decodeFromJsonElement<List<Lab>>(labs.getValue("labs"))
        val labLine = CampusLine(term, periods, meetings, classLabs, listOf(json.decodeFromJsonElement<Exam>(labs.getValue("exam"))), holidays, null, guide = guide)
        fun labBrief(event: LineEvent) = JsonObject(brief(event) + mapOf("id" to JsonPrimitive(event.id), "lab" to (event.lab?.let { JsonPrimitive(it.id) } ?: JsonNull)))
        val orders = listOf(listOf("exam", "lab", "class", "run"), listOf("class", "run", "exam", "lab"))
        labs.getValue("days").jsonArray.forEach { item ->
            val day = item.jsonObject
            val date = LocalDate.parse(day.getValue("date").jsonPrimitive.content)
            val events = labLine.on(date)
            assertEquals(date.toString(), day.getValue("events"), JsonArray(events.map(::labBrief)))
            assertEquals(day.getValue("alongside").jsonArray.map { row -> row.jsonArray.map { it.jsonPrimitive.content } }, events.map { event -> labLine.overlapping(event).map { it.id } })
            assertEquals(day.getValue("layers"), JsonArray(orders.map { order -> JsonArray(CampusLine.layers(events, order).map { buildJsonObject { put("id", it.event.id); put("under", it.under) } }) }))
            assertEquals(day.getValue("clusters"), JsonArray(orders.map { order -> JsonArray(CampusLine.clusters(events, order).map { run ->
                buildJsonObject { put("front", run.front.id); put("events", JsonArray(run.events.map { JsonPrimitive(it.id) })); put("start", run.start); put("end", run.end) } }) }))
        }
        val dayOff = labs.getValue("dayOff").jsonObject
        val off = json.decodeFromJsonElement<Lab>(dayOff.getValue("lab"))
        assertEquals(dayOff.getValue("events"), JsonArray(CampusLine(term, periods, meetings, listOf(off), emptyList(), holidays, null, guide = guide).on(LocalDate.parse(off.date)).map(::labBrief)))
        labs.getValue("moments").jsonArray.forEach { item ->
            val at = item.jsonObject.getValue("now").jsonObject
            assertEquals(item.jsonObject.getValue("next"), labLine.next(Moment(LocalDate.parse(at.getValue("date").jsonPrimitive.content), at.getValue("min").jsonPrimitive.int))?.let(::labBrief) ?: JsonNull)
        }
        assertEquals(labs.getValue("tones").jsonObject.mapValues { it.value.jsonPrimitive.int }, CourseTones.of(labLine))
        assertEquals(labs.getValue("last").jsonPrimitive.content, labLine.lastLesson().toString())
        labs.getValue("choices").jsonArray.forEach { item ->
            val choices = json.decodeFromJsonElement<LabChoices>(item.jsonObject.getValue("choices"))
            assertEquals(item.jsonObject.getValue("expected").jsonArray.map { it.jsonPrimitive.content }, Labs.attending(classLabs, choices).map { it.id })
        }
        labs.getValue("personal").jsonArray.forEach { item ->
            val extra = item.jsonObject.getValue("extraClasses").jsonArray.map { it.jsonPrimitive.content }
            val got = Labs.combine(classLabs, extra, json.decodeFromJsonElement(item.jsonObject.getValue("all")))
            assertEquals(item.jsonObject.getValue("expected").jsonArray.map { it.jsonPrimitive.content }, got.map { it.id })
        }
    }
    @Test fun everyClassWeekGreysTheSameLessonsOffTheirWeek() {
        var count = 0
        golden.getValue("schedules").jsonArray.forEach { entry ->
            val meetings = json.decodeFromJsonElement<List<TeachingMeeting>>(entry.jsonObject.getValue("meetings"))
            entry.jsonObject.getValue("weeks").jsonArray.forEach { item ->
                val week = item.jsonObject.getValue("week").jsonPrimitive.int
                val cells = WeekPattern.offWeekLessons(meetings, week)
                assertEquals("week $week", json.decodeFromJsonElement<List<OffWeekLesson>>(item.jsonObject.getValue("cells")), cells)
                count += cells.size
            }
        }
        assertTrue(count > 0)
    }
    @Test fun eventsOnADayMatchIncludingHolidaysAndMorningRuns() {
        golden.getValue("days").jsonArray.forEach { day ->
            val date = LocalDate.parse(day.jsonObject.getValue("date").jsonPrimitive.content)
            assertEquals(date.toString(), day.jsonObject.getValue("events"), JsonArray(line.on(date).map(::brief)))
        }
    }
    @Test fun nextEventAndRunProgressMatch() {
        golden.getValue("moments").jsonArray.forEach { item ->
            val test = item.jsonObject
            val at = test.getValue("now").jsonObject
            val now = Moment(LocalDate.parse(at.getValue("date").jsonPrimitive.content), at.getValue("min").jsonPrimitive.int)
            assertEquals(test.getValue("next"), line.next(now)?.let(::brief) ?: JsonNull)
            val expected = test.getValue("run").jsonObject
            val tally = CampusLine.tally(run, now)
            assertEquals(expected.getValue("count").jsonPrimitive.int, tally.count)
            assertEquals(expected.getValue("need").jsonPrimitive.int, tally.need)
            assertEquals(expected.getValue("planned").jsonPrimitive.int, tally.planned)
            assertEquals(expected["nextBonus"]?.takeUnless { it is JsonNull }?.jsonArray?.map { it.jsonPrimitive.int }, tally.nextBonus)
            assertEquals(expected.getValue("done").jsonPrimitive.int, tally.done)
            assertEquals(test.getValue("plan").jsonArray.map { it.jsonPrimitive.content }, CampusLine.planRuns(run, line, now))
            assertEquals(test.getValue("week").jsonPrimitive.content, line.weekShown(now).toString())
        }
    }
    @Test fun aLessonOffItsWeekOpensWhereItNextMeets() = golden.getValue("around").jsonArray.forEach { item ->
        val test = item.jsonObject
        assertEquals(test["date"]?.jsonPrimitive?.contentOrNull, line.meetingAround(test.getValue("meeting").jsonPrimitive.content, LocalDate.parse(test.getValue("from").jsonPrimitive.content))?.date?.toString())
    }
    @Test fun lessonsHiddenBehindASlotAreTheSame() = golden.getValue("sharing").jsonArray.forEach { item ->
        val test = item.jsonObject
        val id = test.getValue("event").jsonPrimitive.content
        val event = (0L..30L).asSequence().map { LocalDate.parse("2026-11-09").plusDays(it) }.flatMap { line.on(it) }.first { it.id == id }
        assertEquals(test.getValue("others").jsonArray.map { it.jsonPrimitive.content }, line.sharingSlot(event).map { it.id })
    }
    @Test fun termTeachingEndsOnTheSameDay() = assertEquals(golden.getValue("lastLesson").jsonPrimitive.content, line.lastLesson().toString())
    @Test fun roomStatesMatchAtEverySampledMoment() {
        val rooms = golden.getValue("rooms").jsonObject
        val days = json.decodeFromJsonElement<List<RoomDay>>(rooms.getValue("days")).associateBy { it.date }
        val reader = RoomReader(periods)
        rooms.getValue("cases").jsonArray.forEach { item ->
            val test = item.jsonObject
            val state = reader.at(days.getValue(test.getValue("date").jsonPrimitive.content), test.getValue("room").jsonPrimitive.content, test.getValue("min").jsonPrimitive.int)
            assertEquals(item.toString(), test.getValue("tier").jsonPrimitive.content, state.tier)
            assertEquals(item.toString(), test.getValue("until").jsonPrimitive.int, state.until)
            assertEquals(item.toString(), test.getValue("minutes").jsonPrimitive.int, state.minutes)
            assertEquals(item.toString(), test.getValue("busy").jsonPrimitive.boolean, state.busy)
        }
    }
    @Test fun identitiesNamesAndAttendanceMatch() {
        val edge = golden.getValue("edgeCases").jsonObject
        edge.getValue("compactPlaces").jsonArray.forEach { item ->
            val test = item.jsonObject
            assertEquals(test.getValue("compact").jsonPrimitive.content, Names.compactPlace(test.getValue("value").jsonPrimitive.content))
        }
        edge.getValue("names").jsonArray.forEach { item ->
            val test = item.jsonObject
            val value = test.getValue("value").jsonPrimitive.content
            assertEquals(test.getValue("course").jsonPrimitive.content, Names.course(value))
            assertEquals(test.getValue("short").jsonPrimitive.content, Names.courseShort(value, guide))
            assertEquals(test.getValue("room").jsonPrimitive.content, Names.room(value))
        }
        val exams = json.decodeFromJsonElement<List<Exam>>(edge.getValue("attendanceExams"))
        edge.getValue("examAttendance").jsonArray.forEach { item ->
            val test = item.jsonObject
            val choices = test.getValue("choices").jsonObject.mapValues { it.value.jsonPrimitive.boolean }
            fun ids(name: String) = test.getValue(name).jsonArray.map { it.jsonPrimitive.content }
            val (attending, skipped) = ExamAttendance.partition(exams, choices)
            assertEquals(ids("attending"), attending.map { it.id })
            assertEquals(ids("skipped"), skipped.map { it.id })
        }
    }
    @Test fun personalLastClass() {
        golden.getValue("edgeCases").jsonObject.getValue("lastClasses").jsonArray.forEach { row ->
            val item = row.jsonObject
            val group = item.getValue("group").jsonPrimitive.content
            val end = json.decodeFromJsonElement<cn.studev.timetable.personal.End>(item.getValue("end"))
            val kept = cn.studev.timetable.personal.finish(term, line.meetings, mapOf(group to end))
            assertEquals(item.getValue("kept").jsonArray.map {
                it.jsonObject.getValue("id").jsonPrimitive.content to json.decodeFromJsonElement<List<Int>>(it.jsonObject.getValue("weeks"))
            }, kept.filter { it.teaching_class.id == group }.map { it.id to it.weeks })
            assertEquals(json.decodeFromJsonElement<List<String>>(item.getValue("later")),
                cn.studev.timetable.personal.affected(term, line.meetings, holidays.keys, group, end))
        }
    }
    @Test fun examRemindersMatch() = golden.getValue("edgeCases").jsonObject.getValue("examReminders").jsonArray.forEach { item ->
        val test = item.jsonObject
        assertEquals(test.getValue("minutes").jsonPrimitive.int, Exams.reminderMinutes(test.getValue("key").jsonPrimitive.content, test.getValue("start").jsonPrimitive.int))
    }
    @Test fun eachTimetableHandsOutTheSameTones() = golden.getValue("tones").jsonArray.forEach { item ->
        val test = item.jsonObject
        val meetings = golden.getValue("schedules").jsonArray.first { it.jsonObject.getValue("class").jsonPrimitive.content == test.getValue("class").jsonPrimitive.content }
            .jsonObject.getValue("meetings").let { json.decodeFromJsonElement<List<TeachingMeeting>>(it) }
        assertEquals(test.getValue("tones").jsonObject.mapValues { it.value.jsonPrimitive.int }, CourseTones.of(meetings))
    }
    @Test fun aConversationBranchesAndThePathShownFollowsTheBranchesChosen() {
        val thread = golden.getValue("thread").jsonObject
        var at = cn.studev.ai.ChatThread()
        thread.getValue("steps").jsonArray.zip(thread.getValue("frames").jsonArray).forEach { (stepJson, frameJson) ->
            val step = stepJson.jsonObject; val frame = frameJson.jsonObject
            val id = step.getValue("id").jsonPrimitive.content
            at = if (step.getValue("op").jsonPrimitive.content == "append")
                at.append(step.getValue("parent").jsonPrimitive.content, id, buildJsonObject { put("role", step.getValue("role")); put("content", step.getValue("content")) })
            else at.choose(id)
            assertEquals(frame.getValue("path").jsonArray.map { it.jsonPrimitive.content }, at.path().map { it.id })
            assertEquals(frame.getValue("tip").jsonPrimitive.content, at.tip())
            assertEquals(frame.getValue("lineage").jsonArray.map { it.jsonPrimitive.content }, at.lineage(at.tip()).map { it.id })
            frame.getValue("siblings").jsonObject.forEach { (node, value) ->
                val expected = value.jsonObject; val got = at.siblings(node)
                assertEquals(expected.getValue("index").jsonPrimitive.int, got.index)
                assertEquals(expected.getValue("count").jsonPrimitive.int, got.count)
                assertEquals(expected["previous"]?.jsonPrimitive?.contentOrNull, got.previous)
                assertEquals(expected["next"]?.jsonPrimitive?.contentOrNull, got.next)
            }
        }
        val chain = cn.studev.ai.ChatThread.chain(listOf(buildJsonObject { put("role", "user"); put("content", "a") }, buildJsonObject { put("role", "assistant"); put("content", "b") }), listOf("x", "y"))
        assertEquals(thread.getValue("chain").jsonArray.map { pair -> pair.jsonArray.map { it.jsonPrimitive.content } }, chain.path().map { listOf(it.id, it.parent) })
    }
    @Test fun conversationsAreNamedByTheirFirstQuestionAndGroupedByTheDayTheyLastChanged() {
        val chats = golden.getValue("chats").jsonObject
        val listed = chats.getValue("listed").jsonArray.map { item -> val chat = item.jsonObject
            cn.studev.ai.SavedChat(chat.getValue("id").jsonPrimitive.content, chat.getValue("title").jsonPrimitive.content, chat.getValue("updated").jsonPrimitive.long, cn.studev.ai.ChatThread.of(chat.getValue("thread").jsonObject)) }
        assertEquals(chats.getValue("titles").jsonArray.map { it.jsonPrimitive.content }, listed.map { cn.studev.ai.Chats.titleOf(it.title, it.thread) })
        assertEquals(chats.getValue("groups").jsonArray.map { group -> group.jsonArray[0].jsonPrimitive.content to group.jsonArray[1].jsonArray.map { it.jsonPrimitive.content } },
            cn.studev.ai.Chats.groups(listed, chats.getValue("now").jsonPrimitive.long).map { (name, list) -> name to list.map { it.id } })
    }
    @Test fun aProviderStreamIsReadIntoTheSameTurnAndTheSameRequestIsMade() {
        val cases = golden.getValue("assistant").jsonObject
        val assistant = cn.studev.ai.Assistant.of(json.parseToJsonElement(File(root, "server/contract/assistant.json").readText()).jsonObject, json.parseToJsonElement(File(root, "server/contract/tools.json").readText()).jsonArray)
        cases.getValue("streams").jsonArray.forEach { item ->
            val case = item.jsonObject; val completion = assistant.Completion()
            assertEquals(case.getValue("pieces").jsonArray.map { it.jsonPrimitive.content }, case.getValue("lines").jsonArray.map { completion.take(it.jsonPrimitive.content) })
            val expected = case.getValue("result").jsonObject; val got = completion.result()
            if (expected["message"] != null) assertEquals(expected.getValue("message"), got.getOrThrow()) else assertEquals(expected.getValue("error").jsonPrimitive.content, got.exceptionOrNull()?.message)
        }
        val first = cases.getValue("situations").jsonArray[0].jsonObject.getValue("situation").jsonObject
        assertEquals(cases.getValue("last"), assistant.request("deepseek-flash", listOf(buildJsonObject { put("role", "user"); put("content", "明天有课吗") }),
            cn.studev.ai.Situation(first["week"]?.jsonPrimitive?.intOrNull, first["class"]?.jsonPrimitive?.contentOrNull, first.getValue("campus").jsonPrimitive.content, first["memory"]?.jsonPrimitive?.contentOrNull),
            java.time.Instant.ofEpochMilli(cases.getValue("at").jsonPrimitive.long), last = true))
        cases.getValue("situations").jsonArray.forEach { item ->
            val case = item.jsonObject; val given = case.getValue("situation").jsonObject
            fun text(key: String) = given[key]?.jsonPrimitive?.contentOrNull
            val situation = cn.studev.ai.Situation(given["week"]?.jsonPrimitive?.intOrNull, text("class"), text("campus")!!, text("memory"))
            assertEquals(given, situation.toJson())
            assertEquals(case.getValue("request"), assistant.request("deepseek-flash", listOf(buildJsonObject { put("role", "user"); put("content", "明天有课吗") }), situation, java.time.Instant.ofEpochMilli(cases.getValue("at").jsonPrimitive.long)))
        }
        val menu = json.parseToJsonElement(File(root, "design/tool-menu.json").readText()).jsonArray
        val listed = menu.flatMap { it.jsonObject.getValue("tools").jsonObject.keys }.toSet()
        val situation = cn.studev.ai.Situation(1, null, "仙林", null)
        val enabled = assistant.toolsFor(situation, setOf("search"))
        val names = enabled.map(::toolName).toSet()
        assertEquals(listed - setOf("remember", "search"), names)
        assertEquals(JsonArray(enabled), assistant.request("deepseek-flash", emptyList(), situation, available = enabled)["tools"])
        assertEquals(null, assistant.request("deepseek-flash", emptyList(), situation, available = emptyList())["tools"])
    }
    @Test fun placesAreFoundByWhatPeopleCallThem() {
        val finding = golden.getValue("finding").jsonObject
        val all = json.decodeFromJsonElement<List<Place>>(golden.getValue("entities"))
        val byId = all.associateBy { it.id }
        finding.getValue("queries").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.toString(), case.getValue("found").jsonArray.map { it.jsonPrimitive.content }, cn.studev.map.Find.places(all, case.getValue("query").jsonPrimitive.content).map { it.id }) }
        finding.getValue("around").jsonArray.forEach { item -> val case = item.jsonObject
            val near = cn.studev.map.Find.meant(all, byId, case.getValue("near").jsonPrimitive.content)
            assertEquals(case.toString(), case.getValue("found").jsonArray.map { val pair = it.jsonArray; pair[0].jsonPrimitive.content to pair[1].jsonPrimitive.long },
                cn.studev.map.Find.around(all, byId, near, case.getValue("what").jsonPrimitive.content).map { it.first.id to it.second }) }
        finding.getValue("meant").jsonArray.forEach { item -> val case = item.jsonObject
            val got = runCatching { cn.studev.map.Find.meant(all, byId, case.getValue("said").jsonPrimitive.content).id }
            if (case["id"] != null) assertEquals(case.getValue("id").jsonPrimitive.content, got.getOrThrow()) else assertEquals(case.getValue("error").jsonPrimitive.content, got.exceptionOrNull()?.message) }
    }
    @Test fun requestedIndoorPlacesKeepTheirRealRoadAccessAndFloor() {
        val byId = json.decodeFromJsonElement<List<Place>>(golden.getValue("entities")).associateBy { it.id }
        val routing = cn.studev.map.Routing
        golden.getValue("routing").jsonArray.forEach { item -> val test = item.jsonObject
            val from = byId.getValue(test.getValue("from").jsonPrimitive.content); val to = byId.getValue(test.getValue("to").jsonPrimitive.content)
            assertEquals(test.getValue("sourceAccess").jsonPrimitive.content, routing.accessId(from))
            assertEquals(test.getValue("targetAccess").jsonPrimitive.content, routing.accessId(to))
            assertEquals(test.getValue("withinBuilding").jsonPrimitive.boolean, routing.positionOnly(from, to, "walk", byId)?.building != null)
            assertEquals(test.getValue("indoorDestination").jsonPrimitive.boolean, routing.inBuilding(to, byId))
            assertEquals(test.getValue("building").jsonPrimitive.content, routing.name(routing.building(to, byId), byId))
            assertEquals(test["fromFloor"]?.jsonPrimitive?.contentOrNull, routing.floor(from))
            assertEquals(test["toFloor"]?.jsonPrimitive?.contentOrNull, routing.floor(to))
            assertEquals(test.getValue("location").jsonPrimitive.content, routing.location(to, byId))
            assertEquals(test.getValue("fromLocation").jsonPrimitive.content, routing.location(from, byId))
            assertEquals(test["continuation"]?.jsonPrimitive?.contentOrNull, if (routing.inBuilding(to, byId)) routing.inside(to, byId) else null)
        }
    }
    @Test fun taskCountDoesNotIncludeStepsCompletedOrRemovedTasks() {
        val call = cn.studev.ai.Steps.Call("t", "list_tasks", "{}")
        fun detail(result: String?) = cn.studev.ai.Steps.of(listOf(call),
            if (result == null) emptyMap() else mapOf("t" to Json.parseToJsonElement(result))).single().detail
        assertEquals("", detail(null))
        assertEquals("", detail("null"))
        assertEquals("查询失败", detail("""{"error":"查询失败"}"""))
        assertEquals("0 项未完成", detail("[]"))
        assertEquals("1 项未完成", detail("""[{"id":"A"},{"parent":"A"},{"done":"2026-01-01"},{"deleted":true}]"""))
    }
    @Test fun stepsAreSaidTheSame() {
        golden.getValue("steps").jsonArray.forEach { item -> val case = item.jsonObject
            val calls = case.getValue("calls").jsonArray.map { val call = it.jsonObject; cn.studev.ai.Steps.Call(call.getValue("id").jsonPrimitive.content, call.getValue("name").jsonPrimitive.content, call.getValue("arguments").jsonPrimitive.content) }
            val steps = cn.studev.ai.Steps.of(calls, case.getValue("results").jsonObject)
            assertEquals(case.getValue("steps").jsonArray.map { val step = it.jsonObject; listOf(step.getValue("name"), step.getValue("label"), step.getValue("detail"), step.getValue("failed"), step.getValue("pending")).map { v -> v.jsonPrimitive.content } },
                steps.map { listOf(it.name, it.label, it.detail, it.failed.toString(), it.pending.toString()) })
            assertEquals(case.getValue("line").jsonPrimitive.content, cn.studev.ai.Steps.line(steps))
        }
    }
    @Test fun courseMaterialsAreFoundAndSaidTheSame() {
        val all = json.decodeFromString<List<CourseMaterials>>(File(campusFiles, "materials.json").readText())
        val cases = golden.getValue("materials").jsonObject
        cases.getValue("cases").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("course").toString(), case.getValue("said"), Materials.said(all, case.getValue("course").jsonPrimitive.content)) }
        cases.getValue("counts").jsonArray.forEach { item -> val case = item.jsonObject
            val found = all.first { it.course == case.getValue("course").jsonPrimitive.content }
            assertEquals(case.getValue("counts").jsonArray.map { it.jsonArray[0].jsonPrimitive.content to it.jsonArray[1].jsonPrimitive.int }, Materials.counts(found.items)) }
    }
    @Test fun courseScheduleAndPlanAnswersAreTheSame() {
        val base = campusFiles
        val lenient = Json { ignoreUnknownKeys = true }
        val index = lenient.decodeFromString<cn.studev.knowledge.KnowledgeIndex>(File(base, "knowledge/knowledge.json").readText())
        val shared = lenient.decodeFromString<List<CourseMaterials>>(File(base, "materials.json").readText())
        val meetings = lenient.decodeFromString<List<cn.studev.data.TeachingMeeting>>(File(base, "teaching/${release.teaching}/meetings.json").readText())
        val plan = lenient.decodeFromString<List<cn.studev.knowledge.CurriculumCourse>>(File(base, "curriculum/courses.json").readText())
        val answers = golden.getValue("answers").jsonObject
        answers.getValue("weeks").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("text").jsonPrimitive.content, cn.studev.world.Answers.weeksText(case.getValue("weeks").jsonArray.map { it.jsonPrimitive.int })) }
        answers.getValue("keys").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("key").jsonPrimitive.content, cn.studev.world.Answers.textKey(case.getValue("id").jsonPrimitive.content)) }
        answers.getValue("course").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("course").toString(), case.getValue("said"), cn.studev.world.Answers.course(index, shared, case.getValue("course").jsonPrimitive.content)) }
        answers.getValue("schedule").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("of").toString(), case.getValue("said"), cn.studev.world.Answers.schedule(meetings, case.getValue("of").jsonPrimitive.content)) }
        answers.getValue("curriculum").jsonArray.forEach { item -> val case = item.jsonObject
            assertEquals(case.getValue("major").toString(), case.getValue("said"), cn.studev.world.Answers.curriculum(plan, case.getValue("major").jsonPrimitive.content, case["grade"]?.jsonPrimitive?.contentOrNull)) }
    }
    @Test fun rememberingIsTheSame() {
        golden.getValue("memory").jsonArray.forEach { item -> val case = item.jsonObject
            val got = runCatching { cn.studev.ai.Memory.remembered(case.getValue("text").jsonPrimitive.content, case.getValue("fact").jsonPrimitive.content) }
            if (case["next"] != null) assertEquals(case.getValue("next").jsonPrimitive.content, got.getOrThrow()) else assertEquals(case.getValue("error").jsonPrimitive.content, got.exceptionOrNull()?.message)
        }
    }
}
