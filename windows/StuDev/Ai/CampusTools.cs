// The tools the AI calls, run on this device over the same interpreters and Rust kernels as the visual entries:
// web/campus/world/campusTools.ts and tools.ts, Android's CampusTools.kt.
using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.Map;
using StuDev.World;
using StuDev.Ui;

namespace StuDev.Ai;

public sealed class CampusTools(Campus campus, List<JsonObject> definitions, Func<string, bool> remember, Action<TaskProposal> propose) : IDisposable
{
    private const int ReadLimit = 8000;
    private static readonly List<Channel> Channels = JsonSerializer.Deserialize(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "world", "channels.json")), StorageJson.Default.ListChannel)!;
    private Search.NativeSearch? search;
    private Space? space;
    private Kernels.Wayfind.Router? router;
    private Repository? spaceSnapshot;

    /** A building as said, as the room data writes it: 教三楼 → 教3. */
    public static string BuildingWord(string said)
    {
        var digits = string.Concat(said.Trim().Select(c => "一二三四五六七八九".IndexOf(c) is var i and >= 0 ? (char)('1' + i) : c));
        return digits.Length > 1 && digits.EndsWith('楼') ? digits[..^1] : digits;
    }

    private JsonObject Arguments(string name, JsonObject args)
    {
        var schema = definitions.FirstOrDefault(d => (string)d["function"]!["name"]! == name)?["function"]!["parameters"]!.AsObject() ?? throw new ArgumentException("未知工具。");
        var fields = schema["properties"]!.AsObject();
        if (!args.All(a => fields.ContainsKey(a.Key)) || !(schema["required"]?.AsArray() ?? []).All(r => args.ContainsKey((string)r!))) throw new ArgumentException("工具参数不完整。");
        foreach (var (key, value) in args)
        {
            var field = fields[key]!; if (value is not JsonValue primitive) throw new ArgumentException("工具参数无效。");
            switch ((string)field["type"]!)
            {
                case "string": if (!primitive.TryGetValue<string>(out var s) || s.Length > 2000) throw new ArgumentException("文字参数无效。"); break;
                case "integer":
                    if (!primitive.TryGetValue<int>(out var n) || n < ((int?)field["minimum"] ?? 0) || n > ((int?)field["maximum"] ?? 1440)) throw new ArgumentException("时间或用时范围无效。"); break;
                case "boolean": if (!primitive.TryGetValue<bool>(out _)) throw new ArgumentException("状态参数无效。"); break;
            }
            if (field["enum"] is JsonArray allowed && !allowed.Any(a => a!.ToJsonString() == primitive.ToJsonString())) throw new ArgumentException("选项无效。");
        }
        return args;
    }

    private Repository Repo => campus.Repository ?? throw new InvalidOperationException("校园数据还没准备好。");
    private async Task<Space> Places()
    {
        var repo = Repo;
        if (space is not null && spaceSnapshot?.Release.Version == repo.Release.Version) return space;
        var next = await Space.Load(repo);
        if (spaceSnapshot?.Release.MapBase != repo.Release.MapBase) { router?.Dispose(); router = null; }
        space = next; spaceSnapshot = repo;
        return next;
    }
    /** A place as the model is told it: what it is, where, and whether it is open now. */
    private static JsonObject Said(Space s, Place place)
    {
        var now = CampusDay.Now(); var parent = place.Parent is { } p ? s.ById.GetValueOrDefault(p) : null;
        var hours = Hours.At(place.Hours, now.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)now.DayOfWeek, now.Hour * 60 + now.Minute);
        var said = new JsonObject { ["id"] = place.Id, ["name"] = PlaceTools.NameOf(place) };
        if (place.Category is not null) said["category"] = place.Category;
        said["where"] = parent is null ? "校外" : parent.Kind == "campus" ? "校内" : $"{parent.Names.FirstOrDefault() ?? parent.Id}里";
        if (hours.Open != Open.Unknown && hours.Today == "00:00–24:00") { said["today"] = "全天"; said["now"] = "24 小时开放"; }
        else if (hours.Open != Open.Unknown) { said["today"] = hours.Today; said["now"] = hours.Open switch { Open.Closed => "已关闭", Open.Closing => $"快关门了，{hours.ClosesAt} 关", _ => $"开着，{hours.ClosesAt} 关" }; }
        return said;
    }

    public async Task<JsonNode?> Execute(string name, JsonObject raw, string call)
    {
        var args = Arguments(name, raw);
        string Text(string key) => (string)args[key]!;
        switch (name)
        {
            case "list_tasks": return TaskTools.List(campus.Tasks);
            case "propose_task": return TaskTools.Propose(campus.Tasks, args, call, propose);
            case "search":
            {
                var channel = Channels.FirstOrDefault(c => c.Label == ((string?)args["in"] ?? "全部")) ?? throw new ArgumentException("没有这个搜索范围。");
                search ??= new Search.NativeSearch(Repo);
                var filters = new JsonObject();
                if (channel.Sources is { Count: > 0 } sources) filters["sourceIds"] = new JsonArray([.. sources.Select(x => (JsonNode)x)]);
                if (channel.Excluded is { Count: > 0 } excluded) filters["excludedSourceIds"] = new JsonArray([.. excluded.Select(x => (JsonNode)x)]);
                var page = await search.Page(Text("query"), 6, "relevance", filters, 0, CancellationToken.None);
                return new JsonArray([.. page.Results.Select(r =>
                {
                    var id = (string)r["id"]!;
                    var o = new JsonObject { ["id"] = System.Text.RegularExpressions.Regex.IsMatch(id, "^(topics|sections)/") ? Answers.TextKey(id) : id, ["title"] = r["title"]!.DeepClone() };
                    if (r["sourceName"] is { } source) o["source"] = source.DeepClone();
                    if (r["publishedAt"]?.GetValue<string>() is { } date) o["date"] = date[..10];
                    if (r.ContainsKey("snippet")) o["snippet"] = r["snippet"]?.DeepClone();
                    o["url"] = r["url"]!.DeepClone();
                    return (JsonNode)o;
                })]);
            }
            case "course": return Answers.Course(JsonSerializer.Deserialize(await Repo.Bytes("knowledge/knowledge.json"), FactsJson.Default.KnowledgeIndex)!, await Repo.Materials(), Text("course"));
            case "schedule": return Answers.Schedule(await Repo.Meetings(), Text("of"));
            case "curriculum": return Answers.Curriculum(JsonSerializer.Deserialize(await Repo.Bytes("curriculum/courses.json"), FactsJson.Default.ListCurriculumCourse)!, Text("major"), (string?)args["grade"]);
            case "read":
            {
                var id = Text("id");
                if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[0-9a-f]{16}$")) throw new UnknownReference();
                var doc = JsonNode.Parse(await Repo.Bytes($"texts/{id[..2]}.json"))![id] ?? throw new UnknownReference();
                var text = (string)doc["text"]!;
                var offset = (int?)args["offset"] ?? 0;
                if (offset < 0 || offset > text.Length) throw new ArgumentException("正文位置超出范围。");
                var end = (int)Math.Min((long)offset + ReadLimit, text.Length);
                var said = new JsonObject { ["id"] = id, ["title"] = doc["title"]!.DeepClone(), ["source"] = doc["source"]!.DeepClone() };
                if (doc["path"] is { } path) said["path"] = path.DeepClone();
                if (doc["published"]?.GetValue<string>() is { } published) said["date"] = published[..10];
                said["url"] = doc["url"]!.DeepClone();
                said["text"] = text.Length > 0 ? text[offset..end] : "这篇的正文没有收录，内容在附件里：把原文链接和附件给对方，不用再找。";
                if (text.Length > end) said["next"] = end;
                said["files"] = new JsonArray([.. doc["files"]!.AsArray().Take(10).Select(f => f!.DeepClone())]);
                return said;
            }
            case "find_place": { var s = await Places(); return new JsonArray([.. Find.Places(s.Places, Text("query")).Select(p => (JsonNode)Said(s, p))]); }
            case "nearby":
            {
                var s = await Places(); var at = Find.Meant(s.Places, s.ById, Text("near"));
                return new JsonObject { ["near"] = PlaceTools.NameOf(at), ["places"] = new JsonArray([.. Find.Around(s.Places, s.ById, at, Text("what")).Select(x => { var o = Said(s, x.Place); o["metres"] = x.Metres; return (JsonNode)o; })]) };
            }
            case "remember": remember(Text("fact")); return new JsonObject { ["remembered"] = true };
            case "free_rooms":
            {
                var date = Assistant.ToolDate(Text("date")); var index = await Repo.Rooms(); var day = await Repo.RoomDay(Clock.Text(date));
                if (day is null) return new JsonObject { ["date"] = Clock.Text(date), ["known"] = false, ["rooms"] = new JsonArray() };
                var reader = new Rooms(await Repo.Periods()); var min = (int)args["minute"]!; var minutes = (int)args["minutes"]!;
                var building = (string?)args["building"];
                var rooms = index.Rooms.Where(World.Rooms.Classroom).Where(r => building is null || r.Building.Contains(BuildingWord(building)))
                    .Select(r => (r.Id, State: reader.At(day, r.Id, min))).Where(r => !r.State.Busy && r.State.Minutes >= minutes)
                    .OrderByDescending(r => r.State.Minutes).ThenBy(r => r.Id, StringComparer.Ordinal).Take(12);
                return new JsonObject { ["date"] = Clock.Text(date), ["known"] = true, ["rooms"] = new JsonArray([.. rooms.Select(r => (JsonNode)new JsonObject { ["room"] = r.Id, ["until"] = r.State.Until, ["minutes"] = r.State.Minutes })]) };
            }
            case "route":
            {
                var s = await Places();
                var from = Find.Meant(s.Places, s.ById, Text("from")); var to = Find.Meant(s.Places, s.ById, Text("to"));
                var mode = (string?)args["mode"] ?? "walk";
                return PlaceTools.Route(from, to, mode, s.ById, () => router ??= new Kernels.Wayfind.Router(s.Network));
            }
        }
        var line = await campus.SharedLine() ?? throw new InvalidOperationException("请先选择班级。个人导入的日程不提供给助手。");
        var now = Moment.Now();
        switch (name)
        {
            case "timeline":
            {
                var start = Assistant.ToolDate(Text("from")); var end = Assistant.ToolDate(Text("to")); var days = end.DayNumber - start.DayNumber;
                if (days is < 0 or > 13) throw new ArgumentException("一次最多查询14天。");
                return new JsonArray([.. Enumerable.Range(0, days + 1).Select(offset =>
                {
                    var day = start.AddDays(offset);
                    return (JsonNode)new JsonObject
                    {
                        ["date"] = Clock.Text(day), ["day"] = ScheduleTools.Day(day),
                        ["events"] = new JsonArray([.. line.On(day).Select(ScheduleTools.Event)]),
                        ["due"] = new JsonArray([.. line.DueOn(day).Select(t => (JsonNode)new JsonObject { ["task"] = t.Id, ["title"] = t.Title, ["when"] = $"{ScheduleTools.Day(Clock.Parse(t.Due!.Date))} {(t.Due.Time is { } m ? Clock.Hm(m) : "当天")}", ["done"] = t.Done is not null })]),
                    };
                })]);
            }
            case "exams":
            {
                var exams = line.Exams.OrderBy(x => x.Date, StringComparer.Ordinal).ThenBy(x => x.Start, StringComparer.Ordinal)
                    .Select(x => ScheduleTools.Exam(x, now));
                return new JsonObject
                {
                    ["exams"] = new JsonArray([.. exams]), ["note"] = line.Guide.Assistant, ["verify"] = line.Guide.Registrar.Url,
                    ["notice"] = new JsonArray([.. line.Guide.Notices.GetValueOrDefault(line.Term.Term, []).Select(s => (JsonNode)s)])
                };
            }
            case "suggest_slots":
            {
                var from = Assistant.ToolDate(Text("from")); var to = Assistant.ToolDate(Text("to"));
                if (to.DayNumber - from.DayNumber is < 0 or > 13) throw new ArgumentException("一次最多排14天。");
                var id = (string?)args["task_id"]; var task = id is null ? null : line.Tasks.FirstOrDefault(t => t.Id == id && t.Deleted != true);
                if (id is not null && task is null) throw new ArgumentException("要移动的待办不存在。");
                return new JsonArray([.. Planning.Available(line, new SlotRequest(Clock.Text(from), Clock.Text(to), (int)args["minutes"]!, Exclude: id, Due: task?.Due), now)
                    .Select(s => (JsonNode)new JsonObject { ["date"] = s.Date, ["start"] = s.Start, ["end"] = s.End, ["day"] = ScheduleTools.Day(Clock.Parse(s.Date)), ["time"] = $"{Clock.Hm(s.Start)}–{Clock.Hm(s.End)}", ["overlaps"] = s.Clashes.Count })]);
            }
        }
        throw new ArgumentException("未知工具。");
    }

    public void Dispose() { search?.Dispose(); router?.Dispose(); }
}
