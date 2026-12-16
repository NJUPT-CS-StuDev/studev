using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev;
using StuDev.Ai;
using StuDev.Data;
using StuDev.Me;
using StuDev.Timetable.Personal;
using StuDev.World;

internal static class TimetableSourcesTest
{
    private static void Report(CampusLine line, Moment now, Action<string, object?, JsonNode?> equal)
    {
        void Check(string name, bool ok) => equal(name, ok, JsonValue.Create(true));
        var offer = Suggestions.Suggest(line, now, []).First(x => x.Key.StartsWith("lab:", StringComparison.Ordinal));
        var date = Clock.Parse(offer.EventDate);
        var events = line.On(date).Select(ScheduleTools.Event).ToList();
        Check("a suggested report has a lab source but no task on the timeline",
            line.Labs.Any(l => "lab:" + l.Id == offer.Key && l.Date == offer.EventDate) && !events.Any(e => e.ContainsKey("task")));
        var tasks = new Tasks("report-workflow");
        var preferences = Preferences.Load();
        preferences.Select(tasks.Owner);
        tasks.Changed += () => line.Tasks = tasks.Live.ToList();
        Check("viewing offers does not add AI tasks or reminders",
            TaskTools.List(tasks)!.AsArray().Count == 0 && !Reminder.ForTasks(tasks).Any());
        Check("suggestions never enter a calendar export", Calendar.Entries(line, new HashSet<string> { "tasks" }).Count == 0);
        offer.Save(tasks, preferences, "other");
        Check("a stale confirmation does not consume a suggestion", !tasks.Live.Any() && preferences.SetAside.Count == 0);
        offer.Save(tasks, preferences, tasks.Owner);
        preferences.Select(tasks.Owner);
        Check("a saved report keeps its source across restarts", preferences.SetAside.SequenceEqual([offer.Key]));
        var saved = new Tasks(tasks.Owner).Live.Single();
        Check("a confirmed offer is saved once without reminders or inferred dates",
            saved.Title == offer.Title && saved.Course == offer.Course && saved is { Due: null, Date: null, Start: null, End: null, Remind: null } &&
            !Reminder.ForTasks(tasks).Any() && !line.On(date).Any(e => e.Task != null) && line.DueOn(date).Count == 0);
        Check("a saved report disappears from offers and is available to AI",
            !Suggestions.Suggest(line, now, []).Any(x => x.Key == offer.Key) && (string?)TaskTools.List(tasks)!.AsArray().Single()!["id"] == saved.Id);
        Check("an unscheduled report still has no calendar date", Calendar.Entries(line, new HashSet<string> { "tasks" }).Count == 0);
        var slots = Planning.Available(line, new SlotRequest(offer.EventDate, offer.EventDate, 30), now, 6);
        var slot = slots.First();
        TaskProposal? draft = null;
        TaskTools.Propose(tasks, new JsonObject
        {
            ["id"] = saved.Id, ["title"] = saved.Title, ["date"] = slot.Date, ["start"] = slot.Start, ["end"] = slot.End
        }, "plan", p => draft = p);
        Check("previewing an AI slot does not schedule a report", draft != null && tasks.Live.Single().Date == null && !Reminder.ForTasks(tasks).Any());
        Check("confirming an AI slot changes the timeline but does not add a reminder",
            TaskTools.Confirm(tasks, draft!) && !Reminder.ForTasks(tasks).Any() &&
            (bool?)ScheduleTools.Event(line.On(date).Single(e => e.Task?.Id == saved.Id))["done"] == false);
        var timed = tasks.Live.Single() with { Remind = [0, 60, 15, 0], Due = new(slot.Date, null, [480, 720]) };
        tasks.Put(timed);
        var alarms = Reminder.ForTasks(tasks).ToList();
        var start = date.ToDateTime(TimeOnly.MinValue).AddMinutes(slot.Start);
        Check("the exact-minute alarm fires only within its minute",
            alarms.Count == 5 && alarms.Single(a => a.Due(start.AddSeconds(50)) && a.At == start).Until == start.AddMinutes(1));
        Check("only the closest missed plan reminder is active",
            alarms.Where(a => a.Title.StartsWith("执行")).Single(a => a.Due(start.AddMinutes(-3))).At == start.AddMinutes(-15));
        Check("all-day due reminders are hours of the day",
            alarms.Where(a => a.Title.StartsWith("截止")).Single(a => a.Due(date.ToDateTime(new TimeOnly(13, 0)))).At.Hour == 12);
        tasks.Put(timed with { Date = Clock.Text(date.AddDays(1)) });
        Check("rescheduling re-arms the plan reminder", Reminder.ForTasks(tasks).Single(a => a.At == start.AddDays(1)).Id != alarms.Single(a => a.At == start).Id);
        tasks.Put(timed);
        TaskTools.Propose(tasks, new JsonObject { ["id"] = timed.Id, ["title"] = timed.Title, ["done"] = true, ["note"] = "已检查排版" }, "done", p => draft = p);
        Check("marking a report done needs confirmation", tasks.Live.Single().Done == null && Reminder.ForTasks(tasks).Any());
        Check("preview names the changed fields", TaskTools.Changes(draft!, tasks).SequenceEqual(["标为已完成", "备注 · 已检查排版"]));
        Check("completed report stays visible to AI and cancels all reminders",
            TaskTools.Confirm(tasks, draft!) && !Reminder.ForTasks(tasks).Any() &&
            tasks.Live.Single().Note == "已检查排版" &&
            (bool?)ScheduleTools.Event(line.On(date).Single(e => e.Task?.Id == saved.Id))["done"] == true &&
            (string?)TaskTools.List(tasks)!.AsArray().Single()!["done"] is { } stamp && stamp != "awaiting-confirmation");
        TaskTools.Propose(tasks, new JsonObject { ["id"] = timed.Id, ["title"] = timed.Title, ["done"] = false, ["note"] = "" }, "reopen", p => draft = p);
        Check("reopening a report and clearing its note are visible before confirmation",
            TaskTools.Changes(draft!, tasks).SequenceEqual(["重新打开", "清空备注"]) && tasks.Live.Single().Done != null);
        var cleared = draft! with { Task = draft!.Task with { Date = null, Start = null, End = null, Due = null } };
        Check("a preview identifies removed dates", TaskTools.Changes(cleared, tasks).Take(2).SequenceEqual(["取消时间安排", "取消截止时间"]));
        tasks.Delete(timed.Id);
        Check("a stale draft cannot restore a deleted task", TaskTools.Changes(draft!, tasks).Single().Contains("变动") && !TaskTools.Confirm(tasks, draft!) &&
            TaskTools.List(tasks)!.AsArray().Count == 0 && !Reminder.ForTasks(tasks).Any());
    }

    private static void WithoutTimetable(Action<string, object?, JsonNode?> equal)
    {
        var tasks = new Tasks("no-timetable");
        equal("empty account has no tasks", TaskTools.List(tasks)!.AsArray().Count, JsonValue.Create(0));
        var main = new PersonalTask { Id = "self", Title = "打印材料", Modified = "" };
        tasks.Put(main);
        tasks.Put(main with { Id = "detail", Parent = main.Id, Title = "检查排版" });
        tasks.Put(main with { Id = "past", Title = "发送邀请", Done = "2026-12-16" });
        tasks.Put(main with { Id = "gone", Deleted = true });
        var before = TaskTools.List(tasks)!.AsArray();
        equal("list_tasks keeps completed and child records", before.Select(t => (string)t!["id"]!), JsonNode.Parse("""["self","detail","past"]"""));
        TaskProposal? pending = null;
        var draft = TaskTools.Propose(tasks, new JsonObject { ["title"] = "打印资料", ["id"] = main.Id }, "call", p => pending = p);
        equal("editing waits for confirmation without a class", (string?)draft["state"] == "awaiting_user_confirmation" &&
            pending?.Expected == tasks.Live.First().Modified && pending?.Task.Title == "打印资料", JsonValue.Create(true));
        var edit = pending!;
        TaskTools.Propose(tasks, new JsonObject { ["title"] = "明早交图" }, "new", p => pending = p);
        var create = pending!;
        var mixed = new[] { create, edit };
        equal("batch action only reflects selected draft kinds", new[]
        {
            TaskTools.ActionLabel([create], new HashSet<string> { create.Key }),
            TaskTools.ActionLabel(mixed, new HashSet<string> { create.Key, edit.Key }),
            TaskTools.ActionLabel(mixed, new HashSet<string> { create.Key }),
            TaskTools.ActionLabel(mixed, new HashSet<string> { edit.Key })
        }, JsonNode.Parse("""["添加全部待办","保存全部待办","添加 1 项待办","保存 1 项待办"]"""));
        equal("drafting without a timetable does not schedule or save", pending is { Id: null, Task: { Date: null, Start: null, Due: null } } &&
            JsonNode.DeepEquals(before, TaskTools.List(new Tasks(tasks.Owner))), JsonValue.Create(true));
        bool rejected = false;
        try { TaskTools.Propose(tasks, new JsonObject { ["title"] = "修改", ["id"] = "gone" }, "removed", p => pending = p); }
        catch (ArgumentException) { rejected = true; }
        equal("a deleted task cannot be proposed for editing", rejected, JsonValue.Create(true));
    }

    private static async Task Guide(Repository installed, string facts, Action<string, object?, JsonNode?> equal)
    {
        var calendar = JsonNode.Parse(await File.ReadAllBytesAsync(Path.Combine(facts, "calendar.json")))!.AsObject();
        var release = installed.Release;
        var term = release.Teaching;
        var seed = (await installed.Stored.Calendar()).Guide;
        Repository Save(string version) => new(release with { Version = version, Base = "/data/" + version },
            _ => Task.FromResult(System.Text.Encoding.UTF8.GetBytes(calendar.ToJsonString())));
        void Publish(CampusGuide guide) => calendar["guide"] = JsonSerializer.SerializeToNode(guide, FactsJson.Default.CampusGuide);
        var installedYear = await installed.Stored.Calendar();
        equal("bundled calendar is available offline", installedYear.Terms.Count, JsonValue.Create(calendar["terms"]!.AsArray().Count));
        calendar.Remove("guide");
        equal("missing guide rejects the snapshot", await new ScheduleReads().Read(ScheduleSource.Calendar, Save("no-guide").Calendar) == null, JsonValue.Create(true));
        var guide = seed with { Notices = new() { [term] = ["第一段", "第二段"] }, ShortCourses = new() { ["测试课程"] = "测试" } };
        Publish(guide);
        calendar["help"] = new JsonObject { ["examNoPublic"] = "导入。", ["future2"] = "日程 📆" };
        var first = Save("first-guide");
        var seen = (await first.Calendar()).Guide.Edition(term);
        equal("collapse remembers heading and paragraphs", seen, JsonValue.Create(guide.Title + "\n第一段\n第二段"));
        var restored = await first.Stored.Calendar();
        equal("offline calendar keeps the same notice", restored.Guide.Edition(term), JsonValue.Create(seen));
        equal("personal timetable omits class warning", restored.Guide.Edition(term, personal: true) == null, JsonValue.Create(true));
        foreach (var other in restored.Terms.Where(t => t.Schedule != null && t.Schedule.Teaching != term))
            equal("other semester has no warning", restored.Guide.Edition(other.Schedule!.Teaching) == null, JsonValue.Create(true));
        var course = new CampusLine(await installed.Stored.Term(), await installed.Stored.Periods(), [], [], [], [], restored) { HiddenLayers = ["lab"] };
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
        equal("advice reloaded from snapshot", restored.Advice("examNoPublic"), JsonValue.Create("导入。"));
        equal("unknown key and valid astral text kept", restored.Advice("future2"), JsonValue.Create("日程 📆"));
        calendar["help"] = new JsonObject { ["classHint"] = "已改" };
        var changed = Save("different-help");
        await changed.Calendar();
        var changedYear = await changed.Stored.Calendar();
        equal("advice replaces rather than merges", changedYear.Advice("examNoPublic") == null && changedYear.Advice("classHint") == "已改", JsonValue.Create(true));
        calendar.Remove("help");
        equal("help is optional", (await Save("no-help").Calendar()).Help.Count, JsonValue.Create(0));
        calendar["help"] = "raw-help";
        var source = calendar.ToJsonString();
        foreach (var help in new[] { "null", "[]", "{\"bad\":1}", "{\"Bad\":\"1\"}", "{\"A_1\":\"1\"}", "{\"a\":null}", "{\"a\":\"   \"}",
                     "{\"a\":\"bad\\t\"}", "{\"a\":\"bad\\u0081\"}", "{\"a\":\"bad\\u2028\"}", "{\"a\":\"bad\\u2029\"}", "{\"a\":\"bad\\ud800\"}" })
        {
            var invalidHelp = new Repository(release with { Version = "bad-help", Base = "/data/bad-help" },
                _ => Task.FromResult(System.Text.Encoding.UTF8.GetBytes(source.Replace("\"raw-help\"", help))));
            equal("invalid help rejected", await new ScheduleReads().Read(ScheduleSource.Calendar, invalidHelp.Calendar) == null, JsonValue.Create(true));
        }
        calendar["help"] = new JsonObject();
        var invalid = Save("bad-guide");
        foreach (var bad in new CampusGuide?[] { null, guide with { Registrar = new("教务处", "https://njupt.edu.cn.example.org/") },
            guide with { Review = "坏\u0081文字" }, guide with { Notices = new() { [term] = [] } }, guide with { Notices = new() { ["2026-2028-1"] = ["正文"] } } })
        {
            if (bad == null) calendar["guide"] = null;
            else Publish(bad);
            var reads = new ScheduleReads();
            equal("invalid guide rejected", await reads.Read(ScheduleSource.Calendar, invalid.Calendar) == null, JsonValue.Create(true));
        }
        Publish(guide);
        var fields = calendar["guide"]!.AsObject();
        fields.Remove("title");
        fields["Title"] = guide.Title;
        equal("guide keys use the published spelling", await new ScheduleReads().Read(ScheduleSource.Calendar, invalid.Calendar) == null, JsonValue.Create(true));
        Publish(guide);
        calendar["guide"]!["registrar"]!["html"] = "extra";
        equal("unexpected link fields rejected", await new ScheduleReads().Read(ScheduleSource.Calendar, invalid.Calendar) == null, JsonValue.Create(true));
        Publish(guide);
        equal("malformed guide not kept in cache", (await invalid.Calendar()).Guide.Edition(term), JsonValue.Create(seen));
    }

    internal static async Task Check(string root, Repository installed, Action<string, object?, JsonNode?> equal)
    {
        var release = installed.Release;
        var term = await installed.Stored.Term();
        var periods = await installed.Stored.Periods();
        var year = await installed.Stored.Calendar();
        var key = term.Term;
        var facts = Path.Combine(root, "public", release.Base.TrimStart('/'));
        WithoutTimetable(equal);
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
        // Use the actual published lectures, lab choices and exams. Attendance is independent for each.
        var choices = Preferences.Load();
        choices.Select("task-suggestions");
        const string suggestionBase = "/data/v5-suggestions";
        var classRepo = new Repository(release with { Version = "v5-suggestions", Base = suggestionBase },
            url => File.ReadAllBytesAsync(Path.Combine(facts, new Uri(url).AbsolutePath[(suggestionBase.Length + 1)..])));
        var selectedPlan = new Plan();
        Task<PersonalLine> ClassLine() => PersonalLine.Read(classRepo, choices, new(selectedPlan, choices.Owner), group,
            term, periods, year, new ScheduleReads());
        var now = new Moment(Clock.Parse(term.Weeks[0].Start), 0);
        var unconfirmed = await ClassLine();
        equal("a class alone cannot add labs or suggest lab reports", unconfirmed.Line.Labs.Count == 0 &&
            !Suggestions.Suggest(unconfirmed.Line, now, []).Any(x => x.Key.StartsWith("lab:")), JsonValue.Create(true));
        var sampleLab = (await classRepo.Labs(group)).OrderBy(l => l.Date).First();
        var sheet = JsonSerializer.Serialize(new { term = key, issues = Array.Empty<string>(),
            rows = new[] { new { course = sampleLab.Course.Name, project = sampleLab.Project, date = sampleLab.Date,
                periods = sampleLab.Periods, location = sampleLab.Location, teachers = sampleLab.Teachers } } });
        var preview = Reader.ParseLabs(sheet, term, periods, selectedPlan);
        equal("preview is local and uses the published bell times", Reader.LabPrompt(key, group).Contains(group) &&
            preview.Next.Labs!.Rows.Single().Start == sampleLab.Start && selectedPlan.Empty, JsonValue.Create(true));
        selectedPlan = preview.Next;
        var initial = await ClassLine();
        equal("only the adopted session is personal", initial.Line.Labs.Single().Project, JsonValue.Create(sampleLab.Project));
        var selectedKinds = new HashSet<string> { "lessons", "exams" };
        var exported = Calendar.Entries(initial.Line, selectedKinds);
        choices.Set("hiddenLayers", new List<string> { "class", "lab", "exam" }, StorageJson.Default.ListString);
        var viewsHidden = (await ClassLine()).Line.Visible();
        equal("display switches do not change explicitly selected calendars",
            viewsHidden.Meetings.Count == 0 && viewsHidden.Labs.Count == 0 && viewsHidden.Exams.Count == 0 &&
            Calendar.Entries(viewsHidden, selectedKinds).Select(x => x.Uid).SequenceEqual(exported.Select(x => x.Uid)), JsonValue.Create(true));
        choices.Change("hiddenLayers", null);
        var offers = Suggestions.Suggest(initial.Line, now, []);
        equal("actual class can offer independent tasks", initial.Line.Labs.Count > 0 && initial.Line.Exams.Count > 0 && offers.Count > 0, JsonValue.Create(true));
        equal("ignoring a suggestion omits only its key", Suggestions.Suggest(initial.Line, now, [offers[0].Key]).Any(x => x.Key == offers[0].Key), JsonValue.Create(false));
        var proposal = offers[0].Accept();
        equal("accepting a suggestion never infers a date", proposal.Title == offers[0].Title && proposal.Course == offers[0].Course &&
            proposal is { Due: null, Date: null, Start: null, End: null, Remind: null }, JsonValue.Create(true));
        // If the personal timetable omits the class sitting, it can only be suggested for a visible lecture.
        bool Recommends(PersonalLine selected) => Reader.Related(selected.Selected.Uncut, [], [current]).Suggestions.Any(s => s.Code == seat.Code);
        equal("a visible lecture has a candidate", Recommends(initial), JsonValue.Create(true));
        Choices.Hide(choices, key, m.TeachingClass.Id);
        var withoutLecture = await ClassLine();
        var removedMeetings = initial.Line.Meetings.Where(row => row.TeachingClass.Id == m.TeachingClass.Id).Select(row => row.Id).ToHashSet();
        equal("removing a course excludes its meetings from calendar exports", exported.Any(e => removedMeetings.Contains(e.Uid)) &&
            !Calendar.Entries(withoutLecture.Line, selectedKinds).Any(e => removedMeetings.Contains(e.Uid)), JsonValue.Create(true));
        equal("a hidden lecture cannot suggest a related exam", Reader.Related(withoutLecture.Selected.Uncut, exams).Links.Any(link => link.Group == m.TeachingClass.Id), JsonValue.Create(false));
        equal("hiding the lecture also removes its candidate", Recommends(withoutLecture), JsonValue.Create(false));
        equal("hiding a lecture does not change labs or exam attendance",
            initial.Line.Labs.Select(l => l.Id).SequenceEqual(withoutLecture.Line.Labs.Select(l => l.Id)) &&
            initial.Line.Exams.Select(e => e.Id).SequenceEqual(withoutLecture.Line.Exams.Select(e => e.Id)), JsonValue.Create(true));
        choices.Set("labs", new LabChoices(Drop: initial.Line.Labs.Select(Choices.LabCourse).Distinct().ToList()), StorageJson.Default.LabChoices);
        var onlyExams = await ClassLine();
        equal("declined labs never create report suggestions", onlyExams.Line.Labs.Count == 0 &&
            Suggestions.Suggest(onlyExams.Line, now, []).All(s => s.Key.StartsWith("exam:")), JsonValue.Create(true));
        Choices.ExamChoices(choices, key, group, initial.Line.Exams.Select(ExamAttendance.Key).Distinct().ToDictionary(x => x, _ => false));
        var withoutEvents = await ClassLine();
        var excluded = initial.Line.Labs.Select(l => l.Id).Concat(initial.Line.Exams.Select(e => e.Id)).ToHashSet();
        equal("declined labs and exams leave no event or alarm in the export",
            excluded.IsSubsetOf(exported.Select(e => e.Uid)) && !Calendar.Entries(withoutEvents.Line, selectedKinds).Any(e => excluded.Contains(e.Uid)), JsonValue.Create(true));
        equal("declined exams cannot resurface as tasks", withoutEvents.Line.Exams.Count == 0 && Suggestions.Suggest(withoutEvents.Line, now, []).Count == 0, JsonValue.Create(true));
        equal("showing or ignoring suggestions never saves a task", File.Exists(Storage.AccountFile("tasks.json", choices.Owner)), JsonValue.Create(false));
        var review = Suggestions.Suggest(onlyExams.Line, now, []).First();
        var reviewTasks = new Tasks(choices.Owner);
        review.Save(reviewTasks, choices, choices.Owner);
        var exam = onlyExams.Line.Exams.First(e => "exam:" + e.Id == review.Key);
        var changedGuide = year.Guide with { ShortCourses = new() { [Names.Course(exam.Course.Name)] = "新简称" } };
        var revised = new CampusLine(term, periods, [], [], [exam], [], year with { Guide = changedGuide }) { Tasks = reviewTasks.Live.ToList() };
        var renamed = Suggestions.Suggest(revised, now, []).Single();
        renamed.Save(reviewTasks, choices, choices.Owner);
        equal("a renamed course cannot re-offer a saved exam or change the saved task", renamed.Title != review.Title &&
            Suggestions.Suggest(revised, now, choices.SetAside).Count == 0 && reviewTasks.Live.Single().Title == review.Title, JsonValue.Create(true));
        Report(initial.Line, now, equal);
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
        var retained = await PersonalLine.Read(absent, Preferences.Load(), store.Read(), null, term, periods, year, retainedReads);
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
        var pendingLine = await PersonalLine.Read(classRepo, choices, new(previous, choices.Owner), group, term, periods, year, new());
        var pendingEntry = Calendar.Entries(pendingLine.Line, new HashSet<string> { "exams" }).Single();
        equal("only the imported exam remains while the public match is pending",
            pendingEntry.Uid == pending.Id && pendingEntry.Date == stale.Date && pendingEntry.Start == Clock.Minutes(stale.Start) &&
            pendingEntry.Summary.Contains("待核对") && pendingEntry.Reminders?.Count == Calendar.DefaultReminders.Count, JsonValue.Create(true));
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
        var readings = await PersonalLine.Read(absent, Preferences.Load(), store.Read(), null, term, periods, year, new());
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
                var calendar = await source.Calendar();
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
