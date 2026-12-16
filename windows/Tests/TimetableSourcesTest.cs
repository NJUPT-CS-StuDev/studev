using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.Me;
using StuDev.Timetable.Personal;
using StuDev.World;

internal static class TimetableSourcesTest
{
    private static async Task Guide(Repository installed, string facts, Action<string, object?, JsonNode?> equal)
    {
        var calendar = JsonNode.Parse(await File.ReadAllBytesAsync(Path.Combine(facts, "calendar.json")))!.AsObject();
        var release = installed.Release;
        var term = release.Teaching;
        var seed = CampusGuide.Bundled;
        Repository Save(string version) => new(release with { Version = version, Base = "/data/" + version },
            _ => Task.FromResult(System.Text.Encoding.UTF8.GetBytes(calendar.ToJsonString())));
        void Publish(CampusGuide guide) => calendar["guide"] = JsonSerializer.SerializeToNode(guide, FactsJson.Default.CampusGuide);
        var installedYear = await installed.Stored.Calendar();
        equal("bundled calendar is available offline", installedYear.Terms.Count, JsonValue.Create(calendar["terms"]!.AsArray().Count));
        calendar.Remove("guide");
        equal("missing guide reads packaged content", (await Save("no-guide").Calendar()).Guide == seed, JsonValue.Create(true));
        var guide = seed with { Notices = new() { [term] = ["第一段", "第二段"] }, ShortCourses = new() { ["测试课程"] = "测试" } };
        Publish(guide);
        var first = Save("first-guide");
        var seen = (await first.Calendar()).Guide.Edition(term);
        equal("collapse remembers heading and paragraphs", seen, JsonValue.Create(guide.Title + "\n第一段\n第二段"));
        var restored = await first.Stored.Calendar();
        equal("offline calendar keeps the same notice", restored.Guide.Edition(term), JsonValue.Create(seen));
        equal("personal timetable omits class warning", restored.Guide.Edition(term, personal: true) == null, JsonValue.Create(true));
        foreach (var other in restored.Terms.Where(t => t.Schedule != null && t.Schedule.Teaching != term))
            equal("other semester has no warning", restored.Guide.Edition(other.Schedule!.Teaching) == null, JsonValue.Create(true));
        var course = new CampusLine(await installed.Stored.Term(), await installed.Stored.Periods(), [], [], [], [], restored.Guide) { HiddenLayers = ["lab"] };
        equal("filtered timetable reads updated names", course.Visible().Short("测试课程"), JsonValue.Create("测试"));
        Publish(guide with { Review = "请重新核对" });
        equal("unrelated edits preserve collapsed state", (await Save("review-guide").Calendar()).Guide.Edition(term), JsonValue.Create(seen));
        Publish(guide with { Notices = new() { [term] = ["第一段", "更新"] } });
        equal("text change reopens the announcement", (await Save("updated-guide").Calendar()).Guide.Edition(term) != seen, JsonValue.Create(true));
        Publish(guide with { Notices = [] });
        var withdrawn = Save("withdrawn-guide");
        await withdrawn.Calendar();
        var quiet = (await withdrawn.Stored.Calendar()).Guide;
        equal("withdrawal survives restart without restoring the seed", quiet.Edition(term) == null, JsonValue.Create(true));
        equal("withdrawal keeps ordinary advice and links", quiet.Check == guide.Check && quiet.Registrar == guide.Registrar && quiet.Bulletin == guide.Bulletin, JsonValue.Create(true));
        var invalid = Save("bad-guide");
        foreach (var bad in new CampusGuide?[] { null, guide with { Registrar = new("教务处", "https://njupt.edu.cn.example.org/") },
            guide with { Notices = new() { [term] = [] } }, guide with { Notices = new() { ["2026-2028-1"] = ["正文"] } } })
        {
            if (bad == null) calendar["guide"] = null;
            else Publish(bad);
            var reads = new ScheduleReads();
            equal("invalid guide rejected", await reads.Read(ScheduleSource.Calendar, invalid.Calendar) == null, JsonValue.Create(true));
        }
        Publish(guide);
        equal("malformed guide not kept in cache", (await invalid.Calendar()).Guide.Edition(term), JsonValue.Create(seen));
    }

    internal static async Task Check(string root, Repository installed, Action<string, object?, JsonNode?> equal)
    {
        var release = installed.Release;
        var term = await installed.Stored.Term();
        var periods = await installed.Stored.Periods();
        var key = term.Term;
        var facts = Path.Combine(root, "public", release.Base.TrimStart('/'));
        await Guide(installed, facts, equal);
        var coursePath = $"teaching/{key}/classes/B240402.json";
        var examPath = $"exams/{key}/classes/B240402.json";
        var schedule = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(facts, coursePath)), FactsJson.Default.ClassSchedule)!;
        var exams = JsonSerializer.Deserialize(File.ReadAllBytes(Path.Combine(facts, examPath)), FactsJson.Default.ClassExams)!.Exams;
        var group = schedule.Klass.Id;
        var current = exams.First(e => Seat.From(e) != null);
        var seat = Seat.From(current)!;
        var examEnd = new Moment(Clock.Parse(current.Date), Clock.Minutes(current.End));
        equal("still in progress", Exams.Agenda(exams, examEnd with { Min = examEnd.Min - 1 }).Upcoming.Contains(current), JsonValue.Create(true));
        equal("ends at the printed minute", Exams.Agenda(exams, examEnd).Ended.Contains(current), JsonValue.Create(true));
        var classChoice = new Dictionary<string, bool> { [ExamAttendance.Key(current)] = false };
        var longer = current with { End = "23:59" };
        var renumbered = current with { Id = "new-id" };
        var classRoster = ExamAttendance.Partition([longer, renumbered], classChoice);
        equal("revised duration restores class sitting", classRoster.Attending.Single() == longer, JsonValue.Create(true));
        equal("renumbered sitting stays excluded", classRoster.Skipped.Single() == renumbered, JsonValue.Create(true));
        var m = schedule.Meetings.First(m => m.Course.Code == seat.Code && m.Teachers.Count > 0);
        var lesson = new Lesson(m.Course.Name, m.Campus ?? "", m.Location ?? "", string.Join("、", m.Teachers.Select(t => t.Name)), m.Weekday, m.Periods, m.Weeks);
        var prefs = Preferences.Load();
        foreach (var (firstDay, semester) in new[] { ("2027-01-08", "2026-2027-1"), ("2027-02-22", "2026-2027-2") })
        {
            var owner = "previous-plan-" + semester;
            var file = Storage.AccountFile("preferences.json", owner);
            Storage.Write(file, $$$"""{"run":{"days":["{{{firstDay}}}"],"adjust":2}}""");
            prefs.Select(owner);
            var plans = RunSettings.Plans(prefs);
            equal("existing run plan follows the date into " + semester,
                plans.Count == 1 && plans.TryGetValue(semester, out var plan) && plan.Adjust == 2 && plan.Days.SequenceEqual([firstDay]), JsonValue.Create(true));
            prefs.Select("");
            equal("another user cannot see " + semester, RunSettings.Plans(prefs).Count, JsonValue.Create(0));
            prefs.Select(owner);
            equal("reopen the same plan after changing accounts", RunSettings.Plans(prefs).Single().Key, JsonValue.Create(semester));
            prefs.Select("");
        }
        Choices.SaveCustom(prefs, key, new("own", "自行安排", [1], [1, 2], [1, 2]));
        var store = new PlanStore(key);
        const string stamp = "2026-12-15T10:00:00Z";
        var firstPlan = new LocalPlan(new(Courses: new(stamp, [lesson])), "a");
        var firstPatch = store.Edits(firstPlan);
        equal("fresh device reads without clearing", store.Edits(new(new(), "a")), new JsonObject { ["term"] = key });
        equal("only imported fields travel", firstPatch["changes"]!.AsObject().Select(x => x.Key).Single(), JsonValue.Create("courses"));
        var changedPlan = firstPlan with { Revision = 2, Pending = ["last", "courses"] };
        equal("explicit removal travels", store.Edits(changedPlan)["changes"]!.AsObject().ContainsKey("last"), JsonValue.Create(true));
        var reviewed = new Remote(3, null, ["courses"]);
        equal("accept other course while retaining local deletion", store.Edits(changedPlan, reviewed, false),
            new JsonObject { ["term"] = key, ["revision"] = 3, ["changes"] = new JsonObject { ["last"] = null } });
        equal("confirm local course against seen revision", store.Edits(changedPlan, reviewed)["revision"]!.GetValue<int>(), JsonValue.Create(3));
        equal("clear covers only the selected term", store.Edits(changedPlan, clear: true),
            new JsonObject { ["term"] = key, ["revision"] = 2, ["changes"] = null });
        var paths = new[] { coursePath, examPath, $"teaching/{key}/meetings.json", $"exams/{key}/index.json", $"exams/{key}/exams.json", "morning-run.json", "calendar.json", $"teaching/{key}/term.json" };
        var groupId = m.TeachingClass.Id;
        var resolved = Reader.Project(new Plan(new(stamp, [lesson])), null,
            File.ReadAllBytes(Path.Combine(facts, paths[2]))).Resolved!;
        equal("bound group", resolved.Single().Binding?.Group, JsonValue.Create(groupId));
        var start = Clock.Parse(term.Weeks.Single(week => week.Week == m.Weeks.First()).Start);
        var end = new End(Clock.Text(start.AddDays(m.Weekday - 1)), m.Periods.Last(), m.Course.Name);
        var chosen = schedule.Meetings.Where(row => row.TeachingClass.Id == groupId).ToList();
        Choices.Add(prefs, key, chosen);
        var absent = new Repository(release with { Version = "v5-absent", Base = "/data/v5-absent" }, null);
        var retainedReads = new ScheduleReads();
        var retained = await PersonalLine.Read(absent, Preferences.Load(), store.Read(), null, term, periods, new([]), retainedReads);
        equal("selected group without catalogue", retained.Line.Meetings.Count, JsonValue.Create(chosen.Count + 1));
        equal("selected group visibly outdated", retainedReads.Missing.Contains(ScheduleSource.Saved), JsonValue.Create(true));
        equal("isolated by person", SelectedCourses.Read("other", key, [groupId], []).Count, JsonValue.Create(0));
        equal("isolated by term", SelectedCourses.Read(prefs.Owner, "other", [groupId], []).Count, JsonValue.Create(0));
        SelectedCourses.Read(prefs.Owner, key, [groupId], [m with { Location = "新教室" }]);
        equal("new group replaces all old meetings", SelectedCourses.Read(prefs.Owner, key, [groupId], []).Single().Location, JsonValue.Create("新教室"));
        Choices.Hide(prefs, key, groupId);
        equal("removed group", SelectedCourses.Read(prefs.Owner, key, [groupId], []).Count, JsonValue.Create(0));
        var clockOnly = new Repository(release with { Version = "v5-clock", Base = "/data/v5-clock" }, url =>
        {
            if (!url.EndsWith("/term.json")) throw new Exception("Requested a class file without a published timetable.");
            return Task.FromResult(JsonSerializer.SerializeToUtf8Bytes(term with { ObservedAt = null }, FactsJson.Default.TeachingTerm));
        });
        var clockReads = new ScheduleReads();
        equal("unpublished roster", await clockReads.Read(ScheduleSource.CourseLinks, clockOnly.Classes) == null, JsonValue.Create(true));
        equal("unpublished meetings", await clockReads.Read(ScheduleSource.CourseLinks, clockOnly.Meetings) == null, JsonValue.Create(true));
        equal("unpublished class", await clockReads.Read(ScheduleSource.CourseLinks, () => clockOnly.Schedule(group)) == null, JsonValue.Create(true));
        var broken = true;
        var bad = new Repository(release with { Version = "v5-unreadable", Base = "/data/v5-unreadable" }, address =>
        {
            var path = new Uri(address).AbsolutePath["/data/v5-unreadable/".Length..];
            return broken && (path == coursePath || path == examPath)
                ? Task.FromResult("{}"u8.ToArray()) : File.ReadAllBytesAsync(Path.Combine(facts, path));
        });
        var failure = new ScheduleReads();
        equal("malformed courses stay unknown", await failure.Read(ScheduleSource.Courses, () => bad.Schedule(group)) == null, JsonValue.Create(true));
        equal("malformed exams stay unknown", await failure.Read(ScheduleSource.Exams, () => bad.Exams(group)) == null, JsonValue.Create(true));
        broken = false;
        equal("valid response after malformed courses", (await bad.Schedule(group)).Meetings.Count, JsonValue.Create(schedule.Meetings.Count));
        equal("valid response after malformed exams", (await bad.Exams(group)).Count, JsonValue.Create(exams.Count));
        var repeated = JsonSerializer.SerializeToUtf8Bytes([current with { Copies = 2 }], FactsJson.Default.ListExam);
        var repeatedRow = Reader.Project(new Plan(null, new(stamp, [seat])), repeated, null).Exams.Single();
        equal("one room with two printed rows", repeatedRow.Review is { Reason: "ambiguous", Count: 1 }, JsonValue.Create(true));
        equal("class preferences cannot exclude a personal row", ExamAttendance.Partition([repeatedRow], classChoice).Attending.Count, JsonValue.Create(1));
        // Use all published rooms, not a single class slice. Reproduces a stale personal time.
        var catalogue = File.ReadAllBytes(Path.Combine(facts, paths[4]));
        var largest = JsonSerializer.Deserialize(catalogue, FactsJson.Default.ListExam)!
            .Select(Seat.From).OfType<Seat>().GroupBy(e => e.Code)
            .Where(g => g.Select(e => (e.Date, e.Start, e.End)).Distinct().Count() == 1
                && g.GroupBy(e => (e.Campus, e.Location)).All(group => group.Count() == 1))
            .OrderByDescending(group => group.Count()).First();
        var fresh = largest.First();
        var stale = fresh with { Date = Clock.Text(Clock.Parse(fresh.Date).AddDays(-1)) };
        var previous = new Plan(null, new(stamp, [stale]));
        var pending = Reader.Project(previous, catalogue, null).Exams.Single();
        equal("single session for many rooms", pending.Review?.Sessions.Count, JsonValue.Create(1));
        equal("deduplicated room count", pending.Review?.Count, JsonValue.Create(largest.Count()));
        equal("same room at a new time", pending.Review?.SameRoom == fresh.Original, JsonValue.Create(true));
        var declined = Reader.Attend(previous, [pending], false);
        store.Save(store.Read(), declined);
        var away = Reader.Project(store.Read().Plan, catalogue, null);
        equal("declined sitting not pending", away.Pending, JsonValue.Create(0));
        equal("declined conflict not shown again", away.Exams.Single() is { Skipped: true, Review: null, Revisit: null }, JsonValue.Create(true));
        var withdrawn = Reader.Project(declined, "[]"u8.ToArray(), null);
        equal("new evidence separate from attendance", withdrawn.Exams.Single() is { Skipped: true, Review: null, Revisit: not null }, JsonValue.Create(true));
        var accept = Reader.Attend(declined, withdrawn.Exams, true);
        equal("restored review", Reader.Project(accept, catalogue, null).Pending, JsonValue.Create(1));
        equal("remove imported file", Reader.ForgetExams(declined).Exams == null, JsonValue.Create(true));
        var confirmed = Reader.Review(key, previous, pending, pending.Review!.SameRoom);
        store.Save(store.Read(), confirmed);
        var restoredChoice = store.Read().Plan;
        var effective = Reader.Project(restoredChoice, catalogue, null).Exams.Single();
        equal("confirmation preserves original", restoredChoice.Exams!.Rows.Single().Date, JsonValue.Create(stale.Date));
        equal("effective date after review", effective.Date, JsonValue.Create(fresh.Date));
        equal("confirmed row needs no comparison", effective.Review == null, JsonValue.Create(true));
        equal("effective date while offline", Reader.Project(restoredChoice, null, null).Exams.Single().Date, JsonValue.Create(fresh.Date));
        var readings = await PersonalLine.Read(absent, Preferences.Load(), store.Read(), null, term, periods, new([]), new());
        var export = Calendar.File("考试", Calendar.Entries(readings.Line, new HashSet<string> { "exams" }), DateTimeOffset.UnixEpoch);
        equal("only the selected exam is exported", export.Contains(effective.Id) && !export.Contains(pending.Id) &&
            export.Contains(fresh.Date.Replace("-", "") + "T" + fresh.Start.Replace(":", "") + "00"), JsonValue.Create(true));
        var alarm = Calendar.Entries(readings.Line, new HashSet<string> { "exams" }, ["week", "early"]).Single();
        equal("calendar alarms follow the selected offsets", alarm.Reminders!.SequenceEqual([10080, 120]), JsonValue.Create(true));
        equal("no alarms means no reminders", Calendar.Entries(readings.Line, new HashSet<string> { "exams" }, []).Single().Reminders!.Count, JsonValue.Create(0));
        var undo = Reader.Review(key, restoredChoice, effective, null);
        equal("undo restores original warning", Reader.Project(undo, catalogue, null).Exams.Single().Review?.Reason, JsonValue.Create("rescheduled"));
        var kept = Reader.Review(key, previous, pending, stale.Original);
        equal("a personally verified exception", Reader.Project(kept, catalogue, null).Exams.Single().Review == null, JsonValue.Create(true));
        equal("withdrawal prompts again", Reader.Project(kept, "[]"u8.ToArray(), null).Exams.Single().Review?.Reason, JsonValue.Create("unlisted"));

        for (var mask = 0; mask < 8; ++mask)
        {
            bool teaching = (mask & 1) == 0, testing = (mask & 2) == 0, offline = (mask & 4) != 0;
            var origin = $"/data/v5-matrix-{mask}";
            async Task<byte[]> Download(string address)
            {
                var path = new Uri(address).AbsolutePath[(origin.Length + 1)..];
                if (!teaching && path.StartsWith("teaching/") && !path.EndsWith("/term.json") || !testing && path.StartsWith("exams/")) throw new IOException(path);
                if (path == paths[2]) return JsonSerializer.SerializeToUtf8Bytes(schedule.Meetings, FactsJson.Default.ListTeachingMeeting);
                if (path == paths[4]) return JsonSerializer.SerializeToUtf8Bytes(exams, FactsJson.Default.ListExam);
                return await File.ReadAllBytesAsync(Path.Combine(facts, path));
            }
            var online = new Repository(release with { Version = $"v5-matrix-{mask}", Base = origin, Labs = null }, Download);
            if (offline)
                foreach (var path in paths)
                    try { await online.Bytes(path); } catch (IOException) { }
            var repo = offline ? online.Stored : online;
            async Task<CampusLine> Read(Repository source, string? klass, ScheduleReads reads)
            {
                var calendar = await reads.Read(ScheduleSource.Calendar, source.Calendar) ?? new CalendarFile([]);
                return (await PersonalLine.Read(source, Preferences.Load(), store.Read(), klass, term, periods, calendar, reads)).Line;
            }
            for (var personal = 0; personal < 4; ++personal)
            {
                var plan = new Plan((personal & 1) != 0 ? new(stamp, resolved) : null, (personal & 2) != 0 ? new(stamp, [seat]) : null);
                store.Save(store.Read(), plan);
                var reads = new ScheduleReads();
                var line = await Read(repo, group, reads);
                void Check(string label, bool ok) => equal($"sources {mask}/{personal}: {label}", ok, JsonValue.Create(true));
                Check("saved", JsonSerializer.Serialize(plan, StorageJson.Default.Plan) == JsonSerializer.Serialize(store.Read().Plan, StorageJson.Default.Plan));
                Check("independent courses", reads.Missing.Contains(ScheduleSource.Courses) == !teaching);
                Check("independent exams", reads.Missing.Contains(ScheduleSource.Exams) == !testing);
                Check("manual", line.Meetings.Count(row => row.Course.Name == "自行安排") == 1);
                Check("courses", line.Meetings.Any(row => row.Course.Name == m.Course.Name) == (plan.Courses != null || teaching));
                Check("exam count", line.Exams.Count == (plan.Exams != null ? 1 : testing ? exams.Count : 0));
                var file = Calendar.File("我的日程", Calendar.Entries(line, new HashSet<string> { "lessons", "exams" }), DateTimeOffset.UnixEpoch).Replace("\r\n ", "");
                Check("export", file.Contains("自行安排") && (plan.Exams == null || file.Contains(seat.Name) && file.Contains("UID:" + line.Exams.Single().Id + "@studev")));
                var own = await Read(repo, null, new());
                Check("no class", own.Meetings.Count == (plan.Courses != null ? 2 : 1) && own.Exams.Count == (plan.Exams != null ? 1 : 0));
                var reopened = await Read(repo.Stored, group, new());
                Check("reopen", reopened.Exams.Select(e => e.Id).SequenceEqual(line.Exams.Select(e => e.Id)));

                if (plan.Courses != null)
                {
                    var bound = own.Meetings.Single(row => row.Id == m.Id);
                    Check("bound course", bound.TeachingClass.Id == groupId && bound.Course.Code == m.Course.Code);
                    store.Save(store.Read(), plan.Until(groupId, end));
                    var last = await Read(repo.Stored, null, new());
                    Check("saved last lesson", last.Meetings.Single(row => row.Id == m.Id).Weeks.SequenceEqual([m.Weeks.First()]));
                    Check("end leaves exams", last.Exams.Select(e => e.Id).SequenceEqual(own.Exams.Select(e => e.Id)));
                    if (plan.Exams != null) Check("saved course code", Reader.Related(last.Meetings, last.Exams).Links.Any(l => l.Group == groupId && l.Basis == "code"));
                    store.Save(store.Read(), plan);
                }
                var added = new Seat("", "自行安排", "", "", "2026-12-18", "08:00", "10:00");
                var combined = Reader.Manual(key, plan, null, added);
                store.Save(store.Read(), combined);
                var mixed = await Read(repo.Stored, group, new());
                Check("manual exam", mixed.Exams.Count == line.Exams.Count + 1);
                var sitting = mixed.Exams.Single(e => e.Course.Name == added.Name);
                Check("only a name link", Reader.Related(mixed.Meetings, mixed.Exams).Links.Single(link => link.Exam == sitting.Id).Basis == "name");
                Check("manual exam without class", (await Read(repo, null, new())).Exams.Count == own.Exams.Count + 1);
                string Export(CampusLine current) => Calendar.File("我的日程", Calendar.Entries(current, new HashSet<string> { "exams" }), DateTimeOffset.UnixEpoch).Replace("\r\n ", "");
                Check("manual exam in calendar", Export(mixed).Contains("UID:" + sitting.Id + "@studev"));
                var hidden = Reader.Attend(combined, [sitting], false);
                store.Save(store.Read(), hidden);
                var reduced = await Read(repo, group, new());
                Check("hidden exam", reduced.Exams.Select(e => e.Id).SequenceEqual(line.Exams.Select(e => e.Id)) && !Export(reduced).Contains(sitting.Id));
                var movedExam = Reader.Manual(key, hidden, 0, added with { Location = "A101" });
                store.Save(store.Read(), movedExam);
                var moved = await Read(repo, group, new());
                var changed = moved.Exams.Single(e => e.Course.Name == added.Name);
                Check("new room needs review", changed.Id != sitting.Id && changed.Location == "A101" && Export(moved).Contains("LOCATION:A101"));
                var remaining = Reader.Manual(key, movedExam, 0, null);
                Check("remove last manual exam", (remaining.Exams == null) == (plan.Exams == null) && remaining.Exams?.Rows.Count == plan.Exams?.Rows.Count);
                store.Save(store.Read(), remaining);
            }
            var saved = JsonSerializer.Serialize(store.Read(), StorageJson.Default.LocalPlan);
            var before = await Read(repo, group, new());
            teaching = testing = true;
            var restored = new ScheduleReads();
            var after = await Read(online, group, restored);
            equal($"recovery {mask}", !restored.Missing.Any() && after.Meetings.Count == 2 && Seat.From(after.Exams.Single()) == seat
                && before.Exams.Single().Id == after.Exams.Single().Id && saved == JsonSerializer.Serialize(store.Read(), StorageJson.Default.LocalPlan), JsonValue.Create(true));
        }
    }
}
