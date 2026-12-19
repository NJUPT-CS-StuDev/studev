using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.Me;
using StuDev.World;
using StuDev.Map;

// These are the TypeScript implementation's released-data vectors, also read by Android's ParityTest.
// The verification executable has no UI dependency and never substitutes a fixture implementation for app code.
// The verification reads test-only shapes too, so it keeps reflection, with the same naming as the app's two contexts.
var factsJson = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower, PropertyNameCaseInsensitive = true, DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };
var storageJson = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true, DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };
var golden = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "golden.json")))!;
var checks = 0;
var failures = new List<string>();
T Read<T>(JsonNode node) => node.Deserialize<T>(factsJson)!;
void Equal(string label, object? value, JsonNode? expected)
{
    checks++;
    var actual = JsonSerializer.SerializeToNode(value, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
    if (!JsonNode.DeepEquals(actual, expected)) failures.Add($"{label}: expected {expected?.ToJsonString()}, got {actual?.ToJsonString()}");
}
// All five-minute ticks must map to the same selected minute at any width; both edges of the black
// marker at either extreme must accept presses, including when the clock is outside the campus day.
foreach (var width in new[] {64.0, 320.5, 601.0})
{
    var rail = new CampusTimeScale(width);
    for (int m = CampusTimeScale.Start; m <= CampusTimeScale.End; m += 5)
        Equal($"map ruler roundtrip {width}/{m}", rail.Pick(rail.X(m)), m);
    Equal("left thumb fits inside target", rail.X(0) >= 1.5, true);
    Equal("right thumb fits inside target", rail.X(1439) <= width - 1.5, true);
    Equal("start clamp", rail.Pick(0), CampusTimeScale.Start);
    Equal("end clamp", rail.Pick(width), CampusTimeScale.End);
}
Equal("unmeasured ruler ignores input", new CampusTimeScale(0).Pick(12), null);
Equal("nonfinite pointer ignored", new CampusTimeScale(250).Pick(double.NaN), null);
// Registration and changing a password share these limits. Login accepts an existing password as entered.
foreach (var (character, min) in new[] { ('x', NewPassword.Min), ('1', NewPassword.NumericMin) })
{
    Equal("short new password", NewPassword.Problem(new string(character, min - 1)) != null, true);
    Equal("minimum new password", NewPassword.Problem(new string(character, min)), null);
}
Equal("maximum new password", NewPassword.Problem(new string('c', NewPassword.Max)), null);
Equal("long new password", NewPassword.Problem(new string('c', NewPassword.Max + 1)) != null, true);
// The sun, within a billionth of a degree: each runtime's sine and arctangent may round the last bit differently.
var longitude = (double)golden["frame"]!["longitude"]!;
var latitude = (double)golden["frame"]!["latitude"]!;
foreach (var test in golden["sun"]!.AsArray())
{
    checks++;
    var (altitude, azimuth) = Sun.At(Clock.Parse((string)test!["date"]!), (int)test["min"]!, longitude, latitude);
    if (Math.Abs(altitude - (double)test["alt"]!) > 1e-9 || Math.Abs(azimuth - (double)test["az"]!) > 1e-9) failures.Add($"sun {test.ToJsonString()}: got {altitude}, {azimuth}");
}
object Brief(LineEvent e) => new { kind = e.Kind, name = e.Name, @short = e.Short, start = e.Start, end = e.End, room = e.Room };
var term = Read<TeachingTerm>(golden["term"]!);
foreach (var item in golden["campusTimes"]!.AsArray())
{
    var at = CampusDay.At(DateTimeOffset.Parse((string)item!["instant"]!));
    Equal("campus time", new { date = Clock.Text(DateOnly.FromDateTime(at)), min = at.Hour * 60 + at.Minute }, item["now"]);
}
var periods = Read<List<TeachingPeriod>>(golden["periods"]!);
foreach (var marker in new[] { "<｜DSML｜", "<｜｜DSML｜｜", "< | | DSML | | " })
{
    var close = "</" + marker[1..];
    var spelled = StuDev.Ai.Assistant.NativeCalls($"{marker}function_calls>{marker}invoke name=\"read\">{marker}parameter name=\"id\" string=\"true\">a.md{close}parameter>{marker}parameter name=\"ids\" string=\"false\">[\"x\"]{close}parameter>{close}invoke>{close}function_calls>");
    Equal("native tool markup", spelled.Select(call => new { name = (string)call["function"]!["name"]!, arguments = JsonNode.Parse((string)call["function"]!["arguments"]!) }), JsonNode.Parse("""[{"name":"read","arguments":{"id":"a.md","ids":["x"]}}]"""));
}
foreach (var row in golden["practice"]!.AsArray().OfType<JsonObject>())
{
    var item = Read<Practice>(row["item"]!);
    Equal("practice title", Practices.Name(item), row["title"]);
    Equal("practice teachers", Practices.Teachers(item).ToList(), row["teachers"]);
    Equal("practice resources", Practices.ResourceName(item), row["course"]);
    foreach (var entry in row["progress"]!.AsArray().OfType<JsonObject>())
        Equal("practice progress", Practices.Progress(item.Weeks, (int?)entry["week"]), entry["text"]);
}
foreach (var test in golden["examHistory"]!["times"]!.AsArray()) Equal("exam time", Exams.Time((string)test!["value"]!), test["text"]);
foreach (var test in golden["examHistory"]!["comparisons"]!.AsArray()) Equal("exam before and after", Exams.ChangeLines(Read<ExamChange>(test!["change"]!)), test["lines"]);
foreach (var test in golden["examHistory"]!["classes"]!.AsArray())
{
    var record = Read<ExamRecord>(test!["record"]!);
    Equal("class exam history groups", Exams.HistoryGroups(Exams.History(record)).Select(g => g.Select(v => v.Id)), test["groups"]);
    Equal("class exam history", Exams.History(record).Select(version => new { id = version.Id, time = Exams.VersionTime(version), seen = Exams.VersionSeen(version), impact = Exams.Impact(version.Baseline, version.Changes), changes = version.Changes.Select(change => new { course = change.Course.Name, kind = change.Change, lines = Exams.ChangeLines(change) }) }), test["versions"]);
}
var repositoryRoot = new DirectoryInfo(AppContext.BaseDirectory);
while (repositoryRoot is not null && !Directory.Exists(Path.Combine(repositoryRoot.FullName, "web"))) repositoryRoot = repositoryRoot.Parent;
if (repositoryRoot is null) throw new InvalidOperationException("Run verification from its source checkout.");
var nativeRelease = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(repositoryRoot.FullName, ".data", "campus-release.json")), StuDev.Data.FactsJson.Default.DataRelease)!;
var dataBase = Path.Combine(repositoryRoot.FullName, "public", nativeRelease.Base.TrimStart('/'));
var yearFile = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(dataBase, "calendar.json")), FactsJson.Default.CalendarFile)!;
var holidays = CampusLine.HolidaysOf(Read<List<CalendarTerm>>(golden["calendar"]!));
foreach (var row in golden["edgeCases"]!["lastClasses"]!.AsArray())
{
    var id = (string)row!["group"]!;
    var end = Read<StuDev.Timetable.Personal.End>(row["end"]!);
    var source = Read<List<TeachingMeeting>>(golden["schedules"]![0]!["meetings"]!);
    var basis = new CampusLine(term, periods, source, [], [], holidays, yearFile);
    var kept = StuDev.Timetable.Personal.End.Finish(term, source, new() { [id] = end });
    Equal("last lesson kept", kept.Where(m => m.TeachingClass.Id == id).Select(m => new { m.Id, m.Weeks }), row["kept"]);
    Equal("later lessons", end.Affected(basis, source, id), row["later"]);
}
var meetings = Read<List<TeachingMeeting>>(golden["schedules"]![0]!["meetings"]!);
var basic = new CampusLine(term, periods, meetings, [], [], holidays, yearFile)
{
    Run = Read<MorningRun>(golden["run"]!),
    RunDays = Read<List<string>>(golden["runDays"]!),
    RunAdjust = 5,
};
{
    var source = meetings[0];
    var custom = new CustomCourse("independent-name", source.Course.Name, [source.Weekday], source.Periods, source.Weeks);
    var named = new CampusLine(term, periods, [source, .. Choices.CustomMeetings(custom)], [], [], holidays, yearFile)
    {
        CourseNames = new() { [CourseIdentity.Key(source.Course.Code, source.Course.Name)] = "PersonalAlias" },
        CourseMeetings = [source],
    };
    var first = Clock.Parse(term.Weeks[0].Start); var lastCourseDay = Clock.Parse(term.Weeks[^1].End);
    var events = Enumerable.Range(0, lastCourseDay.DayNumber - first.DayNumber + 1).SelectMany(offset => named.On(first.AddDays(offset))).ToList();
    Equal("custom name independent from public alias", events.First(e => e.Meeting?.TeachingClass.Id == $"custom:{custom.Id}").Name, JsonValue.Create(source.Course.Name));
    Equal("public course retains personal alias", events.First(e => e.Meeting?.Id == source.Id).Name, JsonValue.Create("PersonalAlias"));
}
foreach (var day in golden["days"]!.AsArray())
    Equal("day " + day!["date"], basic.On(Clock.Parse(day["date"]!.GetValue<string>())).Select(Brief), day["events"]);
foreach (var item in golden["edgeCases"]!["names"]!.AsArray())
{
    var text = item!["value"]!.GetValue<string>();
    Equal("course " + text, Names.Course(text), item["course"]);
    Equal("short " + text, basic.Short(text), item["short"]);
    Equal("room " + text, Names.Room(text), item["room"]);
}
foreach (var item in golden["edgeCases"]!["colours"]!.AsArray())
    Equal("identity", CourseIdentity.Key(item!["course"]!["code"]?.GetValue<string>(), item["course"]!["name"]!.GetValue<string>()), item["identity"]);
{
    // Which exams one attends: every one but those taken away, which stay listed; other courses' exams offered for clean-up.
    var attendanceExams = golden["edgeCases"]!["attendanceExams"]!.Deserialize(FactsJson.Default.ListExam)!;
    foreach (var item in golden["edgeCases"]!["examAttendance"]!.AsArray())
    {
        var choices = item!["choices"]!.AsObject().ToDictionary(p => p.Key, p => p.Value!.GetValue<bool>());
        var (attending, skipped) = ExamAttendance.Partition(attendanceExams, choices);
        Equal("exam attending", attending.Select(x => x.Id), item["attending"]);
        Equal("exam skipped", skipped.Select(x => x.Id), item["skipped"]);
    }
}
foreach (var item in golden["edgeCases"]!["compactPlaces"]!.AsArray())
    Equal("compact place", Names.CompactPlace((string)item!["value"]!), item["compact"]);
foreach (var item in golden["tones"]!.AsArray())
{
    var schedule = golden["schedules"]!.AsArray().First(s => (string?)s!["class"] == (string?)item!["class"]);
    var line = new CampusLine(term, periods, Read<List<TeachingMeeting>>(schedule!["meetings"]!), [], [], holidays, yearFile);
    Equal("course tones " + item!["class"], CourseTones.Of(line), item["tones"]);
}
var labData = golden["labs"]!;
var labLine = new CampusLine(term, periods, Read<List<TeachingMeeting>>(labData["meetings"]!), Read<List<Lab>>(labData["labs"]!), [Read<Exam>(labData["exam"]!)], holidays, yearFile);
foreach (var day in labData["days"]!.AsArray())
{
    var events = labLine.On(Clock.Parse(day!["date"]!.GetValue<string>()));
    Equal("labs " + day["date"], events.Select(e => new { kind = e.Kind, name = e.Name, @short = e.Short, start = e.Start, end = e.End, room = e.Room, id = e.Id, lab = e.Lab?.Id }), day["events"]);
    string[][] orders = [["exam", "lab", "class", "run"], ["class", "run", "exam", "lab"]];
    for (var order = 0; order < orders.Length; order++)
    {
        Equal("layers", CampusLine.Layers(events, orders[order]).Select(l => new { id = l.Event.Id, under = l.Under }), day["layers"]![order]);
        Equal("clusters", CampusLine.Clusters(events, orders[order]).Select(c => new { front = c.Front.Id, events = c.Events.Select(e => e.Id), start = c.Start, end = c.End }), day["clusters"]![order]);
    }
}
var tasksData = golden["tasks"]!;
var tasks = tasksData["list"]!.Deserialize<List<PersonalTask>>(storageJson)!;
var now = new Moment(Clock.Parse(tasksData["now"]!["date"]!.GetValue<string>()), tasksData["now"]!["min"]!.GetValue<int>());
foreach (var item in tasksData["groups"]?.AsArray() ?? [])
{
    var task = tasks.First(t => t.Id == item!["id"]!.GetValue<string>());
    Equal("task group " + task.Id, TaskRules.Group(task, now), item!["group"]);
}
foreach (var item in tasksData["reminders"]?.AsArray() ?? [])
{
    var task = tasks.First(t => t.Id == item!["id"]!.GetValue<string>());
    var at = TaskRules.ReminderAt(task, item!["remind"]!.GetValue<int>(), (string?)item["anchor"] ?? "plan");
    Equal("task reminder", at is null ? null : new { date = Clock.Text(at.Value.Date), min = at.Value.Min }, item["at"]);
}
foreach (var test in labData["choices"]!.AsArray())
    Equal("lab attendance", Choices.Labs(labLine.Labs, test!["choices"]!.Deserialize<LabChoices>(storageJson)).Select(l => l.Id), test["expected"]);
var quickCourses = tasksData["courses"]!.Deserialize<List<QuickCourse>>(storageJson)!;
foreach (var test in tasksData["parse"]!.AsArray())
{
    var parsed = QuickTasks.Parse(test!["input"]!.GetValue<string>(), new(Clock.Parse("2026-11-12"), 600), quickCourses);
    Equal("quick task " + test["input"], JsonSerializer.SerializeToNode(parsed, storageJson), test["result"]);
}
labLine.Tasks = tasks;
// A glance outside the app: the same day, week, term, due tasks and exams at the same moment as the TypeScript.
object Ids(List<LineEvent> events) => events.Select(e => e.Id);
foreach (var test in golden["glance"]!["moments"]!.AsArray())
{
    var at = new Moment(Clock.Parse(test!["now"]!["date"]!.GetValue<string>()), test["now"]!["min"]!.GetValue<int>());
    var day = Glance.Day(labLine, at);
    Equal("glance day", new { date = Clock.Text(day.Date), events = Ids(day.Events) }, test["day"]);
    Equal("glance week", Glance.Week(labLine, at).Select(d => new { date = Clock.Text(d.Date), events = Ids(d.Events) }), test["week"]);
    Equal("glance due", Glance.Due(labLine, at).Select(t => t.Id), test["due"]);
    Equal("glance exams", Glance.Exams(labLine, at).Select(d => new { date = Clock.Text(d.Date), days = d.Days, events = Ids(d.Events) }), test["exams"]);
    var next = Glance.NextChange(labLine, at);
    Equal("glance next", new { date = Clock.Text(next.Date), min = next.Min }, test["next"]);
}
Equal("glance term", Glance.Term(labLine).Select(w => new { week = w.Week, start = Clock.Text(w.Start), days = w.Days.Select(d => new { date = Clock.Text(d.Date), lessons = d.Lessons, exam = d.Exam, off = d.Off }) }), golden["glance"]!["term"]);
foreach (var day in tasksData["days"]!.AsArray())
{
    var date = Clock.Parse(day!["date"]!.GetValue<string>());
    Equal("tasks on line", labLine.On(date).Select(e => new { kind = e.Kind, name = e.Name, @short = e.Short, start = e.Start, end = e.End, room = e.Room, id = e.Id, lab = e.Lab?.Id }), day["events"]);
    Equal("task deadlines", labLine.DueOn(date).Select(t => t.Id), day["due"]);
}
{
    var exam = labLine.Exams.Single();
    var date = Clock.Parse(exam.Date);
    var end = Clock.Minutes(exam.End);
    foreach (var (at, ended) in new[] {
        (new Moment(date.AddDays(-1), 1439), false), (new Moment(date, end - 1), false),
        (new Moment(date, end), true), (new Moment(date, end + 1), true), (new Moment(date.AddDays(1), 0), true) })
    {
        var item = StuDev.Ai.ScheduleTools.Exam(exam, at);
        Equal("exam end at campus minute", (string?)item["date"] == exam.Date && (bool?)item["ended"] == ended && !item.ContainsKey("done"), true);
    }
    var actual = labLine.On(date).First(e => e.Exam != null);
    var plain = StuDev.Ai.ScheduleTools.Event(actual);
    Equal("only tasks have completion", !plain.ContainsKey("task") && !plain.ContainsKey("done"), true);
    var task = labLine.Tasks.First(t => t is { Date: not null, Start: not null, Parent: null, Deleted: not true });
    var planned = labLine.On(Clock.Parse(task.Date!)).First(e => e.Task?.Id == task.Id);
    foreach (var done in new[] { false, true })
    {
        var item = StuDev.Ai.ScheduleTools.Event(planned with { Task = task with { Done = done ? task.Modified : null } });
        Equal("scheduled task completion", (string?)item["task"] == task.Id && (bool?)item["done"] == done, true);
    }
}
Equal("task order", tasks.Order(TaskRules.Order).Select(t => t.Id), tasksData["order"]);
foreach (var test in tasksData["nextLessons"]!.AsArray())
{
    var next = labLine.NextLesson((string)test!["course"]!, new Moment(Clock.Parse((string)test["now"]!["date"]!), (int)test["now"]!["min"]!));
    Equal("next lesson", next is null ? null : new { date = Clock.Text(next.Date), start = next.Start, id = next.Id }, test["next"]);
}
foreach (var test in tasksData["suggestions"]!.AsArray())
{
    var at = new Moment(Clock.Parse((string)test!["now"]!["date"]!), (int)test["now"]!["min"]!);
    var got = Suggestions.Suggest(labLine, at, test["setAside"]!.AsArray().Select(k => (string)k!).ToList());
    Equal("suggestions", got.Select(s => new { key = s.Key, title = s.Title, course = s.Course, eventDate = s.EventDate }), test["expected"]);
    foreach (var suggestion in got)
    {
        var saved = suggestion.Accept();
        Equal("accepted suggestion has no implicit deadline or reminder", saved.Title == suggestion.Title && saved.Course == suggestion.Course
            && saved is { Due: null, Date: null, Start: null, End: null, Remind: null }, JsonValue.Create(true));
    }
}
var sync = tasksData["sync"]!;
Equal("task merge", JsonSerializer.SerializeToNode(TaskRules.Merge(sync["mine"]!.Deserialize<List<PersonalTask>>(storageJson)!, sync["theirs"]!.Deserialize<List<PersonalTask>>(storageJson)!), storageJson), sync["merged"]);
foreach (var test in tasksData["moves"]!.AsArray())
{
    var task = tasks.First(t => t.Id == (string)test!["id"]!);
    var shown = test!["shown"]!.AsArray().Select(id => tasks.First(t => t.Id == (string)id!)).ToList();
    var changes = TaskRules.Move(task, (string)test["group"]!, (int)test["index"]!, shown, now);
    var node = JsonSerializer.SerializeToNode(changes, storageJson)!;
    foreach (var changed in node.AsArray()) changed!.AsObject().Remove("modified");
    Equal("task move", node, test["changed"]);
}
foreach (var test in golden["moments"]!.AsArray())
{
    var moment = new Moment(Clock.Parse((string)test!["now"]!["date"]!), (int)test["now"]!["min"]!);
    Equal("next", basic.Next(moment) is { } e ? Brief(e) : null, test["next"]);
    Equal("run plan", basic.PlanRuns(moment), test["plan"]);
    Equal("week shown", Clock.Text(basic.WeekShown(moment)), test["week"]);
    var tally = basic.RunTally(moment);
    Equal("run done", tally.Done, test["run"]!["done"]); Equal("run planned", tally.Planned, test["run"]!["planned"]);
    Equal("run count", tally.Count, test["run"]!["count"]); Equal("run need", tally.Need, test["run"]!["need"]);
}
Equal("last lesson", basic.LastLesson() is { } last ? Clock.Text(last) : null, golden["lastLesson"]);
foreach (var test in golden["around"]!.AsArray())
    Equal("meeting around", basic.Around((string)test!["meeting"]!, Clock.Parse((string)test["from"]!)) is { } e ? Clock.Text(e.Date) : null, test["date"]);
var semantics = golden["semantics"]!;
foreach (var test in semantics["cases"]!.AsArray())
{
    var line = new CampusLine(term, periods, labLine.Meetings, labLine.Labs, labLine.Exams, holidays, yearFile) { Preferences = test!["preferences"]!.Deserialize<Dictionary<string, EventChoice>>(storageJson) };
    var date = Clock.Parse((string)semantics["request"]!["from"]!);
    var events = line.On(date);
    Equal("scheduling attitudes", events.Select(e => new { id = e.Id, avoid = e.Avoid, layer = e.Layer }), test["events"]);
    Equal("scheduling layers", CampusLine.Layers(events).Select(l => new { id = l.Event.Id, under = l.Under }), test["layers"]);
    Equal("available slots", Planning.Available(line, semantics["request"]!.Deserialize<SlotRequest>(storageJson)!, new(Clock.Parse((string)semantics["now"]!["date"]!), (int)semantics["now"]!["min"]!)).Take(4), test["slots"]);
}
var roomReader = new Rooms(periods);
var roomDays = Read<List<RoomDay>>(golden["rooms"]!["days"]!);
foreach (var test in golden["rooms"]!["cases"]!.AsArray())
{
    var state = roomReader.At(roomDays.First(day => day.Date == (string)test!["date"]!), (string)test!["room"]!, (int)test["min"]!);
    Equal("room state", new { tier = state.Tier, busy = state.Busy, until = state.Until, minutes = state.Minutes }, new JsonObject { ["tier"] = test["tier"]!.DeepClone(), ["busy"] = test["busy"]!.DeepClone(), ["until"] = test["until"]!.DeepClone(), ["minutes"] = test["minutes"]!.DeepClone() });
}
Equal("Windows 5 reads only its own campus entry", StuDev.Data.Repository.CampusEntry.AbsolutePath, JsonValue.Create("/campus-release-v5.json"));
Equal("native route graph pin", nativeRelease.Formats.Wayfind, JsonValue.Create("wayfind-graph/2"));
Equal("native bundle has v5 data and mandatory formats", Repository.Valid(nativeRelease), JsonValue.Create(true));
var firstPack = nativeRelease with { Version = "v5-r20261215162914850" };
var nextPack = nativeRelease with { Version = "v5-r20261215165453405" };
Equal("same facts, newer index", Repository.Newer(nextPack, firstPack), JsonValue.Create(true));
Equal("same facts, superseded index", Repository.Newer(firstPack, nextPack), JsonValue.Create(false));
Equal("a stale network release cannot replace the local school year",
    Repository.Newer(nativeRelease with { Version = "v5-previous", BuiltAt = "2000-01-01T00:00:00Z" }, nativeRelease), JsonValue.Create(false));
Equal("a later data snapshot wins even with a different time offset",
    Repository.Newer(nativeRelease with { Version = "v5-later", BuiltAt = "2099-01-01T08:00:00+08:00" }, nativeRelease), JsonValue.Create(true));
var wrongCampusReceipts = new (string, DataRelease)[]
{
    ("unprefixed data", nativeRelease with { Version = "older", Base = "/data/older" }),
    ("unprefixed map", nativeRelease with { MapBase = "/space/older" }),
    ("unprefixed knowledge", nativeRelease with { KnowledgeBase = "/knowledge/older" }),
    ("unprefixed search", nativeRelease with { SearchBase = "/search/older" }),
    ("unprefixed stable search", nativeRelease with { SearchStableBase = "/search/older" }),
    ("unprefixed texts", nativeRelease with { TextsBase = "/texts/older" }),
    ("absolute resource address", nativeRelease with { MapBase = StuDev.Product.CampusOrigin + nativeRelease.MapBase }),
    ("wrong search format", nativeRelease with { Formats = nativeRelease.Formats with { Search = "unsupported" } }),
    ("old route format", nativeRelease with { Formats = nativeRelease.Formats with { Wayfind = "wayfind-graph/1" } }),
    ("missing scene receipt", nativeRelease with { Twin = null! }),
    ("different scene path", nativeRelease with { Twin = nativeRelease.Twin with {
        Pack = nativeRelease.Twin.Pack with { Url = "/space/older/仙林/twin/twin.pack" } } }),
};
foreach (var (name, receipt) in wrongCampusReceipts)
    Equal("Windows v5 rejects " + name, Repository.Valid(receipt), JsonValue.Create(false));
var nativeMapPath = nativeRelease.MapBase.TrimStart('/');
var nativeGraph = Path.Combine(repositoryRoot.FullName, "public", nativeMapPath, "仙林", "network.json");
WayfindNativeParity.Run(nativeGraph, Path.Combine(repositoryRoot.FullName, "node_modules", ".cache", "parity", "navigation.json"));
var places = Read<List<Place>>(golden["entities"]!); var byId = places.ToDictionary(p => p.Id);
using (var router = new StuDev.Kernels.Wayfind.Router(File.ReadAllText(nativeGraph)))
{
    var answer = router.Route("""
        {"origin":{"type":"position","position":[118.9262,32.1146],"level":0},"destination":{"type":"target","id":"仙林/教4"},"mode":"walk","avoid_steps":false,"max_snap_distance_m":100,"alternatives":3}
        """);
    var path = JsonNode.Parse(answer)?["routes"]?[0]?["path"]?.AsArray();
    Equal("native wayfind returns authored heights", path is { Count: >= 2 }
        && path.All(node => node?["heightM"] is not null && node?["level"] is not null), JsonValue.Create(true));

    // An ordinary entrance can lead to a mapped door. A floor, or a room without a door, cannot
    // locate the traveller at the entrance. Cycling must retain the option of a real indoor walk.
    var door = byId["仙林/教1-101"]; var upstairs = byId["仙林/教1-201"];
    var other = byId["仙林/教2-101"]; var withoutDoor = byId["仙林/教2-100"];
    var outside = byId["仙林/2食堂公交站"];
    static string RouteStep(JsonObject result) => StuDev.Ai.Steps.Of([new("r", "route", "{}")], new() { ["r"] = result })[0].Detail;
    foreach (var (start, end, mode, canWalk) in new[] {
        (door, door, "walk", false), (door, upstairs, "bike", true), (door, byId["仙林/教1"], "walk", false),
        (byId["仙林/教1/2"], door, "walk", false), (withoutDoor, other, "walk", false), (other, withoutDoor, "walk", false)
    })
    {
        var context = Routing.Context(start, end, mode, byId);
        Equal($"locations only {mode} {start.Id} to {end.Id}", context.WithinBuilding && !context.NeedsRoute
            && context.IndoorWalk == canWalk && context.SamePlace == (start.Id == end.Id), JsonValue.Create(true));
        var result = StuDev.Ai.PlaceTools.Route(start, end, mode, byId, () => throw new Exception("A location lookup requested a road"));
        Equal("indoor AI result", (string?)result["scope"] == "within-building" && (string?)result["building"] == context.Building
            && result["distance_m"] is null && result["duration_s"] is null && result["arrival"] is null
            && (string?)result["from_floor"] == Routing.Floor(start) && (string?)result["to_floor"] == Routing.Floor(end)
            && (string?)result["steps"]![0] == $"起点：{context.FromLocation}" && (string?)result["steps"]![1] == $"目的地：{context.Location}"
            && ((string)result["url"]!).EndsWith("&mode=bike") == (mode == "bike")
            && RouteStep(result).EndsWith(" · 同在" + context.Building), JsonValue.Create(true));
    }
    Equal("same outdoor place has no building or route", Routing.Context(outside, outside, "walk", byId)
        is { SamePlace: true, WithinBuilding: false, NeedsRoute: false }, JsonValue.Create(true));
    var here = StuDev.Ai.PlaceTools.Route(outside, outside, "walk", byId, () => throw new Exception("A place cannot route to itself"));
    Equal("same outdoor AI result", (string?)here["scope"] == "same-place" && here["distance_m"] is null && here["building"] is null
        && (string?)here["steps"]![0] == "起点和终点相同" && RouteStep(here).EndsWith(" · 起点和终点相同"), JsonValue.Create(true));
    foreach (var (start, end, mode, entrance, changeFloor) in new[] {
        (door, byId["仙林/教1-102"], "walk", false, false), (door, upstairs, "walk", false, true),
        (byId["仙林/教1"], door, "walk", false, false), (door, other, "bike", true, false), (door, other, "walk", false, false)
    })
    {
        var label = $"{mode} {start.Id} to {end.Id}";
        Equal("needs real route " + label, Routing.Context(start, end, mode, byId).NeedsRoute, JsonValue.Create(true));
        var route = Routing.Routes(router, Routing.Endpoint(start, mode, byId), end, mode, byId, 3)[0]!;
        Equal("measured path " + label, (double)route["distance_m"]! > 0 && (double)route["duration_s"]! > 0
            && Routing.EntersOnFoot(end, route, byId) == entrance, JsonValue.Create(true));
        if (changeFloor) Equal("walk crosses floors", route["path"]!.AsArray().Select(p => p!["level"]!.ToString()).Distinct().Count() > 1, JsonValue.Create(true));
        var result = StuDev.Ai.PlaceTools.Route(start, end, mode, byId, () => router);
        Equal("measured AI path " + label, (long)result["distance_m"]! == (long)Math.Round((double)route["distance_m"]!, MidpointRounding.AwayFromZero)
            && (long)result["duration_s"]! > 0 && RouteStep(result).Contains(" 米")
            && (entrance ? (string?)result["arrival"] == "教2入口" && RouteStep(result).EndsWith(" · 到教2入口")
                && (string?)result["steps"]!.AsArray()[^2] == "到达教2入口" && (string?)result["steps"]!.AsArray()[^1] == "进入教2后，前往1 层 · 教2-101"
                : result["arrival"] is null && result["scope"] is null), JsonValue.Create(true));
    }
}
foreach (var test in golden["routing"]!.AsArray())
{
    var sourcePlace = byId[(string)test!["from"]!]; var targetPlace = byId[(string)test["to"]!];
    Equal("route source access", Routing.AccessId(sourcePlace), test["sourceAccess"]);
    Equal("route target access", Routing.AccessId(targetPlace), test["targetAccess"]);
    var context = Routing.Context(sourcePlace, targetPlace, "walk", byId);
    Equal("route within building", context.WithinBuilding, test["withinBuilding"]);
    Equal("route indoor destination", Routing.InBuilding(targetPlace, byId), test["indoorDestination"]);
    Equal("route building", context.Building, test["building"]);
    Equal("route origin floor", Routing.Floor(sourcePlace), test["fromFloor"]);
    Equal("route destination floor", Routing.Floor(targetPlace), test["toFloor"]);
    Equal("route position", context.Location, test["location"]);
    Equal("route origin position", context.FromLocation, test["fromLocation"]);
    Equal("route indoor continuation", Routing.InBuilding(targetPlace, byId) ? Routing.Inside(targetPlace, byId) : null, test["continuation"]);
}
foreach (var test in golden["finding"]!["queries"]!.AsArray()) Equal("place query", Find.Places(places, (string)test!["query"]!).Select(p => p.Id), test["found"]);
foreach (var test in golden["finding"]!["meant"]!.AsArray())
{
    try { Equal("place meant", Find.Meant(places, byId, (string)test!["said"]!).Id, test["id"]); }
    catch (ArgumentException error) { Equal("place ambiguity", error.Message, test!["error"]); }
}
foreach (var test in golden["finding"]!["around"]!.AsArray())
    Equal("places around", Find.Around(places, byId, Find.Meant(places, byId, (string)test!["near"]!), (string)test["what"]!).Select(p => new object[] { p.Place.Id, p.Metres }), test["found"]);
foreach (var test in golden["labels"]!.AsArray())
{
    var place = byId[(string)test!["id"]!];
    Equal("map label", LabelRules.Of(place, byId), test["rule"]);
    Equal("teaching label", place.Kind == "building" ? LabelRules.Of(place, byId, true) : null, test["teaching"]);
}
// The AI: the request a provider is sent, a stream read into a turn, the steps said, the thread, the chats, memory.
var assistantCases = golden["assistant"]!;
foreach (var test in assistantCases["addresses"]!.AsArray())
{
    Equal("endpoint", StuDev.Ai.Models.Endpoint((string)test!["base"]!), test["endpoint"]);
    Equal("address", StuDev.Ai.Models.AddressError((string)test["base"]!) is not null, test["invalid"]);
}
var assistant = StuDev.Ai.Assistant.Shared;
Equal("numeric loopback model", StuDev.Ai.Models.AddressError("http://127.0.0.1:8000/v1") is null, JsonValue.Create(true));
foreach (var address in new[] { "http://localhost:9316/v1", "http://localhost.example.com/v1", "http://192.168.1.4/v1", "http://user@127.0.0.1:9000/v1", "http://127.0.0.1:9000/v1?q=test", "http://127.0.0.1:9000/v1#test" })
    Equal("model rejects cleartext networks and credentials in URL", StuDev.Ai.Models.AddressError(address) is not null, JsonValue.Create(true));
var stableThread = StuDev.Ai.ChatThread.Empty.Append("", "question", new() { ["role"] = "user" }).Append("question", "original", new() { ["role"] = "assistant" }).Append("original", "continued", new() { ["role"] = "assistant" }).Append("question", "fork", new() { ["role"] = "assistant" }).Append("fork", "tool", new() { ["role"] = "tool" }).Append("tool", "fork-answer", new() { ["role"] = "assistant" });
var stableChat = new StuDev.Ai.SavedChat("chat", "", 0, stableThread);
var providerChoice = new StuDev.Ai.ModelChoice("test", "web-a");
var switchedChat = StuDev.Ai.SavedChat.Of((stableChat with { Choice = providerChoice }).ToJson());
Equal("selected provider and model survive save and reopen", switchedChat.Choice == providerChoice, JsonValue.Create(true));
Equal("tool rounds keep their branch", switchedChat.Thread.Lineage("fork-answer").Select(n => n.Id).ToArray(), new JsonArray("question", "fork", "tool", "fork-answer"));
var preferredQuestion = StuDev.Ai.ChatThread.Empty.Append("", "tool-question", new() { ["role"] = "user", ["content"] = "/查考试 下周的" }, ["exams"]);
var reopenedQuestion = StuDev.Ai.ChatThread.Of(preferredQuestion.ToJson()).Path().Single();
Equal("the tools a question names stay on its user turn outside the provider message", reopenedQuestion.PreferredTools, new JsonArray("exams"));
Equal("provider message carries no local tool selection field", reopenedQuestion.Message.ContainsKey("preferredTools"), JsonValue.Create(false));
var webTool = new StuDev.Ai.BrowserCapability("icourse.outline", "web_icourse_doutline", "课程目录（中国大学 MOOC）", "读取课程目录。",
    new() { ["type"] = "object", ["properties"] = new JsonObject(), ["additionalProperties"] = false });
var offeredCampus = assistant.ToolsFor(new(null, null, "仙林", null));
var campusMenu = StuDev.Ai.ToolMenu.For(offeredCampus, [webTool]).SelectMany(group => group.Items).ToList();
Equal("the menu cannot add a tool excluded by its current catalogue", campusMenu.Any(item => item.Name is "remember" or "web_icourse_doutline"), JsonValue.Create(false));
var offeredBrowser = new List<JsonObject> { webTool.Definition() };
var browserMenu = StuDev.Ai.ToolMenu.For(offeredBrowser, [webTool]).Single();
Equal("a granted read-only tool uses its registered label and schema", new { browserMenu.Group, browserMenu.Items[0].Label, browserMenu.Items[0].AllowsEmpty },
    new JsonObject { ["group"] = "Local Runtime", ["label"] = webTool.Title, ["allowsEmpty"] = true });
var preferredRequest = assistant.Request("own", [reopenedQuestion.Message], new(null, null, "仙林", null), DateTimeOffset.UtcNow,
    offered: offeredCampus, preferredTools: reopenedQuestion.PreferredTools);
Equal("the model is reminded of the tools the question names",
    ((string)preferredRequest["messages"]![0]!["content"]!).Contains("点名了这些工具：exams", StringComparison.Ordinal), JsonValue.Create(true));
var partialThread = stableThread.Append("continued", "next-question", new() { ["role"] = "user" }).Append("next-question", "partial", new() { ["role"] = "assistant", ["content"] = "partial answer" });
Equal("a stopped partial answer stays in its conversation", (stableChat with { Thread = partialThread }).Thread.Lineage("partial").Last().Id, JsonValue.Create("partial"));
try { assistant.Read().Take("data: {\"error\":{\"message\":\"请先打开模型网页\",\"code\":\"provider_not_ready\"}}"); failures.Add("provider SSE error was ignored"); }
catch (InvalidOperationException error) { Equal("SSE error retains its actionable reason", error.Message, JsonValue.Create("请先打开模型网页")); }
foreach (var test in assistantCases["streams"]!.AsArray())
{
    var completion = assistant.Read();
    Equal("stream pieces", test!["lines"]!.AsArray().Select(l => completion.Take((string)l!)), test["pieces"]);
    var expected = test["result"]!;
    try { var turn = completion.Result(); checks++; if (!JsonNode.DeepEquals(turn, expected["message"])) failures.Add($"stream turn: expected {expected["message"]?.ToJsonString()}, got {turn.ToJsonString()}"); }
    catch (InvalidOperationException error) { Equal("stream error", error.Message, expected["error"]); }
}
StuDev.Ai.Situation SituationOf(JsonNode given) => new(given["week"] is JsonValue w && w.TryGetValue<int>(out var week) ? week : null, given["class"]?.GetValue<string>(), (string?)given["campus"], given["memory"]?.GetValue<string>());
var asked = DateTimeOffset.FromUnixTimeMilliseconds((long)assistantCases["at"]!);
var question = new List<JsonObject> { new() { ["role"] = "user", ["content"] = "明天有课吗" } };
void Same(string label, JsonNode actual, JsonNode? expected) { checks++; if (!JsonNode.DeepEquals(actual, expected)) failures.Add($"{label}: expected {expected?.ToJsonString()[..Math.Min(400, expected.ToJsonString().Length)]}, got {actual.ToJsonString()[..Math.Min(400, actual.ToJsonString().Length)]}"); }
Same("last request", assistant.Request("deepseek-flash", question, SituationOf(assistantCases["situations"]![0]!["situation"]!), asked, last: true), assistantCases["last"]);
foreach (var test in assistantCases["situations"]!.AsArray()) Same("request", assistant.Request("deepseek-flash", question, SituationOf(test!["situation"]!), asked), test["request"]);
foreach (var test in golden["steps"]!.AsArray())
{
    var calls = test!["calls"]!.AsArray().Select(c => new StuDev.Ai.Call((string)c!["id"]!, (string)c["name"]!, (string)c["arguments"]!)).ToList();
    var steps = StuDev.Ai.Steps.Of(calls, test["results"]!.AsObject().ToDictionary(kv => kv.Key, kv => kv.Value?.DeepClone()));
    Equal("steps", steps.Select(s => new { name = s.Name, label = s.Label, detail = s.Detail, failed = s.Failed, pending = s.Pending }), test["steps"]);
    Equal("steps line", StuDev.Ai.Steps.Line(steps), test["line"]);
}
var thread = golden["thread"]!;
var tree = StuDev.Ai.ChatThread.Empty;
foreach (var (step, frame) in thread["steps"]!.AsArray().Zip(thread["frames"]!.AsArray()))
{
    var id = (string)step!["id"]!;
    tree = (string)step["op"]! == "append" ? tree.Append((string)step["parent"]!, id, new JsonObject { ["role"] = step["role"]!.DeepClone(), ["content"] = step["content"]!.DeepClone() }) : tree.Choose(id);
    Equal("thread path", tree.Path().Select(n => n.Id), frame!["path"]);
    Equal("thread tip", tree.Tip(), frame["tip"]);
    Equal("thread lineage", tree.Lineage(tree.Tip()).Select(n => n.Id), frame["lineage"]);
    foreach (var (node, value) in frame["siblings"]!.AsObject())
    {
        var got = tree.SiblingsOf(node);
        Equal("siblings", new { index = got.Index, count = got.Count }, new JsonObject { ["index"] = value!["index"]!.DeepClone(), ["count"] = value["count"]!.DeepClone() });
    }
}
Equal("thread chain", StuDev.Ai.ChatThread.Chain([new() { ["role"] = "user", ["content"] = "a" }, new() { ["role"] = "assistant", ["content"] = "b" }], ["x", "y"]).Path().Select(n => new[] { n.Id, n.Parent }), thread["chain"]);
var chatCases = golden["chats"]!;
var listed = chatCases["listed"]!.AsArray().Select(c => new StuDev.Ai.SavedChat((string)c!["id"]!, (string)c["title"]!, (long)c["updated"]!, StuDev.Ai.ChatThread.Of(c["thread"]!.AsObject()))).ToList();
Equal("chat titles", listed.Select(c => StuDev.Ai.Chats.TitleOf(c.Title, c.Thread)), chatCases["titles"]);
Equal("chat groups", StuDev.Ai.Chats.Groups(listed, (long)chatCases["now"]!).Select(g => new object[] { g.Name, g.Chats.Select(c => c.Id) }), chatCases["groups"]);
foreach (var test in golden["memory"]!.AsArray())
{
    try { Equal("memory", StuDev.Ai.Memory.Remembered((string)test!["text"]!, (string)test["fact"]!), test["next"]); }
    catch (ArgumentException error) { Equal("memory error", error.Message, test!["error"]); }
}
var allMaterials = JsonSerializer.Deserialize<List<CourseMaterials>>(File.ReadAllText(Path.Combine(dataBase, "materials.json")), factsJson)!;
foreach (var test in golden["materials"]!["cases"]!.AsArray()) Same("materials said", Lessons.MaterialsSaid(allMaterials, (string)test!["course"]!), test["said"]);
foreach (var test in golden["materials"]!["counts"]!.AsArray()) Equal("material counts", Lessons.KindCounts(allMaterials.First(m => m.Course == (string)test!["course"]!).Items).Select(k => new object[] { k.Kind, k.Count }), test!["counts"]);
// What the AI is told about a course, a schedule and a training plan.
{
    var knowledgeIndex = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(dataBase, "knowledge", "knowledge.json")), StuDev.Data.FactsJson.Default.KnowledgeIndex)!;
    var plan = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(dataBase, "curriculum", "courses.json")), StuDev.Data.FactsJson.Default.ListCurriculumCourse)!;
    var allMeetings = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(dataBase, "teaching", nativeRelease.Teaching, "meetings.json")), StuDev.Data.FactsJson.Default.ListTeachingMeeting)!;
    var answers = golden["answers"]!;
    foreach (var test in answers["weeks"]!.AsArray()) Equal("weeks text", StuDev.Ai.Answers.WeeksText(test!["weeks"]!.AsArray().Select(w => (int)w!)), test["text"]);
    foreach (var test in answers["keys"]!.AsArray()) Equal("text key", StuDev.Ai.Answers.TextKey((string)test!["id"]!), test["key"]);
    foreach (var test in answers["course"]!.AsArray()) Same($"course {(string)test!["course"]!}", StuDev.Ai.Answers.Course(knowledgeIndex, allMaterials, (string)test["course"]!), test["said"]);
    foreach (var test in answers["schedule"]!.AsArray()) Same($"schedule {(string)test!["of"]!}", StuDev.Ai.Answers.Schedule(allMeetings, (string)test["of"]!), test["said"]);
    foreach (var test in answers["curriculum"]!.AsArray()) Same($"curriculum {(string)test!["major"]!}", StuDev.Ai.Answers.Curriculum(plan, (string)test["major"]!, (string?)test["grade"]), test["said"]);
}
var syncCase = golden["settingsSync"]!;
var original = syncCase["original"]!.DeepClone().AsObject();
Same("settings parts", SettingsSync.PartsOf(original), syncCase["initial"]);
Same("settings merge", SettingsSync.Merge(syncCase["initial"]!.AsObject(), syncCase["theirs"]!.AsObject()), syncCase["merged"]);
var stamped = original.DeepClone().AsObject(); stamped["modified"] = new JsonObject(SettingsSync.Sections.Where(s => original[s] is not null).Select(s => new KeyValuePair<string, JsonNode?>(s, "1970-01-01T00:00:00.000Z")));
var takenSettings = SettingsSync.Taken(stamped, syncCase["merged"]!.AsObject())!; takenSettings.Remove("modified");
var expectedTaken = syncCase["taken"]!.DeepClone().AsObject(); expectedTaken.Remove("modified");
Same("settings taken", takenSettings, expectedTaken);
var recommendPlaces = Read<List<Place>>(golden["places"]!); var from = Read<double[]>(golden["from"]!);
foreach (var test in golden["recommend"]!.AsArray())
    Equal("recommend", Places.Recommendations(recommendPlaces, (int)test!["day"]!, (int)test["hour"]! * 60 + (int)test["minute"]!, from).Select(s => new { id = s.Place.Id, state = s.Status.Open.ToString().ToLowerInvariant() }), test["expected"]);
foreach (var test in golden["hoursCases"]!.AsArray())
    Equal("opening", Hours.At(JsonDocument.Parse(test!["hours"]!.ToJsonString()).RootElement, (int)test["day"]!, (int)test["minute"]!).Open.ToString().ToLowerInvariant(), test["state"]);
await SearchTest.Check(repositoryRoot.FullName, Equal);
await AccountTest.Check(Equal);
Console.WriteLine($"Windows parity: {checks} checks, {failures.Count} failures");
foreach (var failure in failures) Console.WriteLine(failure);
return failures.Count == 0 ? 0 : 1;
