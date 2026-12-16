// The one way in: everything searchable is one document in one index, so a query has one ranking, one set of
// highlights and one way to page — here, on the web and in the app. SearchApp.tsx and RoomsBrowse.tsx, natively.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Search;


public sealed partial class SearchScreen : Screen
{
    private const int PageSize = 10;
    private static readonly List<Channel> Channels = JsonSerializer.Deserialize(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "world", "channels.json")), StorageJson.Default.ListChannel)!;
    private static readonly HashSet<string> Entities = ["courses", "teachers", "classes", "teaching-classes", "exams", "rooms", "places", "topics", "sections"];
    private static readonly HashSet<string> FillerSections = ["Direct detail links", "显示更多", "更多", "查看更多", "More"];
    private static readonly Regex FileSuffix = new(@"\.[a-z0-9]{1,5}$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex FileTypePattern = new(@"\.([a-z0-9]{2,5})(?:$|[?#])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly (string Value, string Label)[] Since = [("", "全部时间"), ("3", "近三天"), ("7", "近一周"), ("30", "近一个月"), ("365", "近一年")];
    private static readonly string[] Campuses = ["仙林", "三牌楼", "锁金"];
    private readonly Campus campus = Campus.Shared;
    private readonly TextBox box;
    private readonly StackPanel body = new();
    private readonly SelectionGroup tabs, range;
    private NativeSearch? search;
    private Repository? searchRepository;
    private Channel channel = Channels[0];
    private string since = "";
    private string? within, sourceOnly, category;
    private bool byDate;
    private int page = 1;
    private CancellationTokenSource? running;
    private (List<JsonObject> Results, int Total, double Seconds)? answer;
    private string? failure;
    private JsonObject? facets;
    private Moment? roomsAt;
    private string roomsCampus = Campuses[0];
    private string? roomsBuilding;
    private bool roomsAll;

    public SearchScreen()
    {
        box = Kit.Field("", "搜索课程、老师、地点、通知、资料", "搜索");
        box.FontSize = 15;
        box.TextChanged += (_, _) => { page = 1; Run(); };
        var column = new StackPanel();
        column.Children.Add(Kit.SearchField(box));
        tabs = Kit.Tabs(Channels.Select(c => (c.Id, c.Label)).ToList(), channel.Id, id =>
        {
            channel = Channels.First(c => c.Id == id);
            sourceOnly = category = null;
            if (within?.StartsWith("term/") == true && id != "academic") within = null;
            byDate = false;
            if (!channel.Dated && channel.Id != "all") since = "";
            page = 1;
            Run();
        }, 16, label: "搜索范围");
        tabs.Margin = new Thickness(0, 12, 0, 0);
        column.Children.Add(tabs);
        range = Kit.TextFilter(Since.Select(s => (s.Value == "" ? "*" : s.Value, s.Label)).ToList(),
            "*", value => { since = value == "*" ? "" : value; page = 1; Run(); }, "发布时间");
        range.Margin = new Thickness(0, 12, 0, 2);
        column.Children.Add(range);
        column.Children.Add(body);
        Children.Add(Pages.Frame(column, 680));
        box.Loaded += (_, _) => box.Focus(FocusState.Programmatic);
        Paint.Turned += Draw;
        campus.Changed += () => DispatcherQueue.TryEnqueue(() => { if (!ReferenceEquals(searchRepository, campus.Repository)) Run(); else if (campus.Repository == null) Draw(); });
        _ = campus.Load();
        Draw();
    }

    public override void Shown(object? argument)
    {
        if (argument is Uri address)
        {
            var query = System.Web.HttpUtility.ParseQueryString(address.Query);
            channel = Channels.FirstOrDefault(item => item.Id == query["scope"]) ?? Channels[0];
            since = Since.Any(item => item.Value == query["since"]) ? query["since"]! : "";
            within = query["within"]; sourceOnly = query["source"]; category = query["type"]; byDate = query["sort"] == "date";
            box.Text = query["q"] ?? ""; page = int.TryParse(query["page"], out var requested) && requested > 0 ? requested : 1; Run();
        }
        else if (argument is ValueTuple<string, string> { Item1: "course" } course) { channel = Channels.First(item => item.Id == "academic"); within = "term/" + course.Item2; category = null; sourceOnly = "courses"; since = ""; byDate = false; box.Text = ""; page = 1; Run(); }
        else if (argument is ValueTuple<string, Moment> { Item1: "rooms" } rooms) { channel = Channels.First(c => c.Id == "room"); within = sourceOnly = category = null; since = ""; byDate = false; box.Text = ""; roomsAt = rooms.Item2; Run(); }
        else if (argument is ValueTuple<string, string> { Item1: "query" } query) { box.Text = query.Item2; }
        // Opened with nothing typed, it shows what is newest, as the web and Android do.
        else if (answer is null && failure is null) Run();
        DispatcherQueue.TryEnqueue(() => box.Focus(FocusState.Programmatic));
    }

    private bool Live => channel.Id == "room" && box.Text.Trim().Length == 0 && within is null;

    private JsonObject Filters()
    {
        var query = box.Text.Trim();
        var filters = new JsonObject();
        if (sourceOnly is not null) filters["sourceIds"] = new JsonArray(sourceOnly);
        else if (channel.Sources is { } sources) filters["sourceIds"] = new JsonArray([.. sources.Select(s => (JsonNode)s)]);
        if (sourceOnly is null && channel.Excluded is { } excluded)
            filters["excludedSourceIds"] = new JsonArray([.. (channel.Id == "all" && System.Text.RegularExpressions.Regex.IsMatch(query, @"\S\s+\S") ? excluded.Where(id => id != "teaching-classes") : excluded).Select(s => (JsonNode)s)]);
        string Ago(int days) => Clock.Text(CampusDay.Today().AddDays(-days));
        if (since.Length > 0) { filters["publishedFrom"] = Ago(int.Parse(since)); filters["publishedTo"] = Ago(0); filters["includeUndated"] = false; }
        else if (query.Length == 0) { filters["publishedTo"] = Ago(0); filters["includeUndated"] = true; }
        if (within is not null) filters["within"] = within;
        if (category is not null) filters["category"] = category;
        return filters;
    }

    private async void Run()
    {
        running?.Cancel();
        if (!ReferenceEquals(searchRepository, campus.Repository))
        {
            search?.Dispose(); search = null;
            searchRepository = campus.Repository;
            facets = null;
            roomIndex = null; reader = null; roomDays.Clear(); roomFailure = null;
        }
        var query = box.Text.Trim();
        if (query.Length == 1 || Live || campus.Repository is null) { answer = null; Draw(); return; }
        var engine = search ??= new NativeSearch(campus.Repository);
        var cancel = (running = new CancellationTokenSource()).Token;
        var started = System.Diagnostics.Stopwatch.StartNew();
        failure = null;
        answer = null;
        Draw();
        try
        {
            await Task.Delay(120, cancel);
            // Nothing typed lists the newest first; a query, the best match first.
            var filters = Filters();
            var sort = byDate || query.Length == 0 ? "date_desc" : "relevance";
            var offset = (page - 1) * PageSize;
            var done = await Task.Run(() => engine.Page(query, PageSize, sort, filters, offset, cancel), cancel);
            if (cancel.IsCancellationRequested) return;
            var last = Math.Max(1, (done.Total + PageSize - 1) / PageSize);
            if (page > last) { page = last; Run(); return; }
            facets = done.Filters;
            answer = (done.Results, done.Total, started.Elapsed.TotalSeconds);
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { return; }
        catch (Exception error) when (error is InvalidDataException or System.Text.Json.JsonException or Kernels.Search.SearchException)
        {
            if (cancel.IsCancellationRequested) return;
            answer = null;
            failure = "暂时无法加载搜索结果。";
        }
        catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException)
        {
            if (cancel.IsCancellationRequested) return;
            answer = null;
            failure = "无法读取搜索数据，请检查网络。";
        }
        Draw();
    }

    private void Draw()
    {
        tabs.SelectedKey = channel.Id;
        range.Visibility = channel.Dated || channel.Id == "all" ? Visibility.Visible : Visibility.Collapsed;
        range.SelectedKey = since == "" ? "*" : since;
        body.Children.Clear();
        if (campus.Repository is null)
        {
            body.Children.Add(campus.Error is { } problem
                ? Pages.Feedback(problem, () => { campus.Retry(); Draw(); })
                : Pages.Feedback("正在加载校园数据…"));
            return;
        }
        if (within is not null) body.Children.Add(Kit.TextAction(within.StartsWith("term/") ? (within.EndsWith("-1") ? "第一学期 ×" : "第二学期 ×") : $"在 {Names.Room(within)} 里 ×", () => { within = null; page = 1; Run(); }));
        if (Live) { Rooms(); return; }
        var query = box.Text.Trim();
        DrawFilters(query.Length > 1);
        if (query.Length == 1) { body.Children.Add(Pages.Empty("请至少输入两个字")); return; }
        if (answer is { Total: > 0 } a)
        {
            var tally = Kit.Text($"{(query.Length == 0 ? $"{a.Total:N0} 条" : a.Total >= 1000 ? "超过 1000 条结果" : $"约 {a.Total:N0} 条结果")}（{a.Seconds:0.00} 秒）{(page > 1 ? $" · 第 {page} 页" : "")}", Role.Caption, "faint", wrap: true);
            tally.FontSize = 12.5; tally.Margin = new Thickness(0, 12, 0, 2); body.Children.Add(tally);
        }
        if (page == 1 && System.Text.RegularExpressions.Regex.IsMatch(query, "空教室|自习"))
            body.Children.Add(Kit.Row("", Kit.Column(1, Kit.Text("查看当前空教室", Role.Body, bold: true), Kit.Text("按楼栋和楼层查看空闲时段", Role.Caption, "muted")), () => { channel = Channels.First(c => c.Id == "room"); box.Text = ""; }));
        if (failure is not null) body.Children.Add(Pages.Feedback(failure, Run));
        else if (answer == null) body.Children.Add(Pages.Feedback("正在搜索…"));
        foreach (var result in answer?.Results ?? []) body.Children.Add(Result(result));
        if (answer is { Total: 0 } && failure is null) body.Children.Add(Pages.Empty(query.Length == 0 ? "这段时间没有结果，试试扩大时间范围。" : $"没有找到“{query}”{(channel.Id != "all" ? "，试试切换到“全部”。" : "，试试更短的关键词。")}"));
        if (answer is { Total: > PageSize } paged)
        {
            var last = (paged.Total + PageSize - 1) / PageSize;
            var nav = new WrapRow { Gap = 4, Margin = new Thickness(0, 20, 0, 0), HorizontalAlignment = HorizontalAlignment.Center };
            if (page > 1) nav.Children.Add(Kit.Button("上一页", () => { page--; Run(); }, Icons.Back));
            var from = Math.Max(1, Math.Min(page - 2, last - 4));
            var numbers = Enumerable.Range(from, Math.Min(last, 5)).Select(n => (n.ToString(), n.ToString())).ToList();
            nav.Children.Add(Kit.TextFilter(numbers, page.ToString(), value => { page = int.Parse(value); Run(); }, "页码"));
            if (page < last) nav.Children.Add(Kit.Button("下一页", () => { page++; Run(); }, Icons.Chevron));
            body.Children.Add(nav);
        }
    }

    private void DrawFilters(bool searching)
    {
        var names = (facets?["sources"] as JsonArray)?.OfType<JsonObject>()
            .GroupBy(item => item["id"]!.GetValue<string>())
            .ToDictionary(group => group.Key, group => group.First()["label"]!.GetValue<string>())
            ?? new Dictionary<string, string>();
        var slots = new WrapRow { Gap = 8, Margin = new Thickness(0, 8, 0, 0) };
        var scope = channel.Sources;
        var sources = scope is { Count: > 1 }
            ? scope.Where(names.ContainsKey).Select(id => (id, names[id])).ToList()
            : channel.Dated ? names.Where(item => channel.Excluded?.Contains(item.Key) != true).Select(item => (item.Key, item.Value)).ToList() : [];
        if (sources.Count > 0)
            slots.Children.Add(Filter("来源", "全部来源", sourceOnly, sources, selected => { sourceOnly = selected; page = 1; Run(); },
                search: ("搜索来源", "没有匹配的来源")));

        if (channel.Dated)
        {
            var live = (facets?["categories"] as JsonArray)?.OfType<JsonObject>().Select(item => item["id"]!.GetValue<string>()).ToHashSet() ?? [];
            var categories = channel.Categories?.Where(item => live.Contains(item.Key)).Select(item => (item.Key, item.Value)).ToList() ?? [];
            if (categories.Count > 0)
                slots.Children.Add(Filter("类型", "全部类型", category, categories, selected => { category = selected; page = 1; Run(); }));
            if (searching)
                slots.Children.Add(Filter("排序", "按相关性", byDate ? "date" : null, [("date", "按时间")], selected => { byDate = selected == "date"; page = 1; Run(); }));
        }
        if (slots.Children.Count > 0) body.Children.Add(slots);
    }

    private static Tap Filter(string name, string all, string? active, List<(string Id, string Label)> choices, Action<string?> select,
        (string Label, string Empty)? search = null)
    {
        return Kit.TextPicker(name, [new Option("*", all), .. choices.Select(o => new Option(o.Id, o.Label))],
            active != null && choices.Any(x => x.Id == active) ? active : "*",
            value => select(value == "*" ? null : value), search: search);
    }

    /** The kernel's highlight ranges, which count Unicode scalar values, marked in a line of text. */
    private static TextBlock Marked(string text, JsonArray? ranges, double size, string colour, string markColour, bool bold = false, bool wrap = false)
    {
        var block = new TextBlock { FontSize = size, Foreground = Paint.Brush(colour), TextWrapping = wrap ? TextWrapping.Wrap : TextWrapping.NoWrap, TextTrimming = TextTrimming.CharacterEllipsis, FontWeight = bold ? FontWeights.Medium : FontWeights.Normal };
        var runes = text.EnumerateRunes().Select(r => r.ToString()).ToList();
        var cursor = 0;
        foreach (var range in ranges ?? [])
        {
            var (start, end) = ((int)range![0]!, (int)range[1]!);
            if (start > cursor) block.Inlines.Add(new Run { Text = string.Concat(runes.Skip(cursor).Take(start - cursor)) });
            block.Inlines.Add(new Run { Text = string.Concat(runes.Skip(start).Take(end - start)), Foreground = Paint.Brush(markColour), FontWeight = FontWeights.SemiBold });
            cursor = end;
        }
        block.Inlines.Add(new Run { Text = string.Concat(runes.Skip(cursor)) });
        return block;
    }

    private FrameworkElement Result(JsonObject r)
    {
        var title = (string)r["title"]!; var source = (string)r["source"]!; var snippet = r["snippet"]?.GetValue<string>();
        var attachments = r["attachments"]?.AsArray() ?? [];
        var adds = !string.IsNullOrWhiteSpace(snippet) && FileName(snippet) != FileName(title)
            && !attachments.Any(f => FileName((string)f!["name"]!) == FileName(snippet));
        var url = (string?)r["url"] ?? "";
        if (Entities.Contains(source))
        {
            var grid = new Grid { ColumnSpacing = 12, Padding = new Thickness(0, 11, 0, 11), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) };
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) }); grid.ColumnDefinitions.Add(new ColumnDefinition()); grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var kind = Kit.Text((string?)r["sourceName"] ?? "", Role.Caption, "faint"); kind.VerticalAlignment = VerticalAlignment.Center; grid.Children.Add(kind);
            var main = new StackPanel { Spacing = 1 };
            var head = Marked(title, r["titleHighlights"]?.AsArray(), 15, "ink", "brand", true);
            if (r["section"]?.GetValue<string>() is { Length: > 0 } section) head.Inlines.Add(new Run { Text = "  " + section, FontSize = 12.5, Foreground = Paint.Brush("muted"), FontWeight = FontWeights.Normal });
            main.Children.Add(head);
            if (source == "rooms" && RoomSaid(((string)r["id"]!)["rooms/".Length..]) is { } room)
            {
                var dot = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 6, Height = 6, Fill = room.Busy ? Paint.Brush("faint") : Paint.Brush("free"), VerticalAlignment = VerticalAlignment.Center };
                main.Children.Add(Kit.Line(5, dot, Kit.Text(room.Text, Role.Caption, "muted")));
            }
            else if (source != "places" && adds) main.Children.Add(Marked(snippet!, r["snippetHighlights"]?.AsArray(), 12.5, "muted", "ink"));
            Grid.SetColumn(main, 1); grid.Children.Add(main);
            var chev = Kit.Icon(Icons.Chevron, 14, "faint"); chev.VerticalAlignment = VerticalAlignment.Center; Grid.SetColumn(chev, 2); grid.Children.Add(chev);
            var tap = new Tap(Paint.Brush("paper"), Paint.Faded("surfaceSunken", .55)) { Content = grid };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, title);
            tap.Click += (_, _) =>
            {
                if (source == "courses") CourseSheet.Open(title, url);
                else App.OpenLink(url);
            };
            return tap;
        }
        var internalLink = url.StartsWith('/');
        var sourceName = internalLink ? "StuDev" : (string?)r["sourceName"] ?? "";
        var sectionName = (string?)r["section"];
        var host = !internalLink && Uri.TryCreate(url, UriKind.Absolute, out var address) ? address.Authority : "";
        var crumbs = string.Join(" › ", new[] { host, FillerSections.Contains(sectionName ?? "") ? "" : sectionName }
            .Where(value => !string.IsNullOrWhiteSpace(value)));
        var doc = new StackPanel { Padding = new Thickness(0, 16, 0, 20) };
        var provenance = Kit.Column(0, Kit.Text(sourceName, Role.Label));
        if (crumbs.Length > 0) provenance.Children.Add(Kit.Text(crumbs, Role.Caption, "muted"));
        var site = Linked(Aside(SourceMark(sourceName, internalLink), provenance, 9), url, sourceName);
        site.Margin = new Thickness(0, 0, 0, 6);
        doc.Children.Add(site);

        var headline = Kit.Text(title, Role.Heading, "searchLink", wrap: true);
        headline.FontSize = 19; headline.LineHeight = 25;
        var type = (string?)r["kind"] == "file" ? FileType(url) : null;
        var titleLink = Linked(type is null ? headline : Aside(TypeBadge(type, true), headline, 7), url, title);
        titleLink.Margin = new Thickness(0, 0, 0, 3);
        doc.Children.Add(titleLink);

        var date = (string?)r["publishedAt"] ?? (string?)r["updatedAt"];
        var when = date is { Length: >= 10 } && DateOnly.TryParseExact(date.AsSpan(0, 10), "yyyy-MM-dd",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out var day) ? $"{day.Year}年{day.Month}月{day.Day}日" : null;
        if (when is not null || adds)
        {
            var excerpt = Marked(adds ? snippet! : "", adds ? r["snippetHighlights"]?.AsArray() : null, 14, "muted", "searchHit", wrap: true);
            if (when is not null) excerpt.Inlines.Insert(0, new Run { Text = adds ? when + " — " : when, Foreground = Paint.Brush("faint") });
            excerpt.MaxLines = 2; excerpt.LineHeight = 22;
            doc.Children.Add(excerpt);
        }
        if (attachments.Count > 0)
        {
            var files = new WrapRow { Gap = 6, Margin = new Thickness(0, 9, 0, 0) };
            foreach (var f in attachments.Take(4))
            {
                var name = FileName((string)f!["name"]!);
                var fileUrl = (string)f["url"]!;
                var extension = (string?)f["extension"];
                var label = string.IsNullOrWhiteSpace(extension) ? FileType(fileUrl) ?? "文件" : extension.ToUpperInvariant();
                var file = Linked(Aside(TypeBadge(label), Kit.Text(name, Role.Caption), 6), fileUrl, $"{label} {name}");
                file.BorderBrush = Paint.Brush("line"); file.BorderThickness = new Thickness(1);
                file.CornerRadius = Kit.Capsule(30); file.MinHeight = 30;
                file.Padding = new Thickness(6, 3, 10, 3);
                file.Ground(Paint.Clear, Paint.Brush("surface"));
                files.Children.Add(file);
            }
            if (attachments.Count > 4) files.Children.Add(Kit.Text($"共 {attachments.Count} 个附件", Role.Caption, "muted"));
            doc.Children.Add(files);
        }
        return doc;
    }

    private static string FileName(string value) => FileSuffix.Replace(value.Trim(), "");
    private static string? FileType(string url) => FileTypePattern.Match(url) is { Success: true } match
        ? match.Groups[1].Value.ToUpperInvariant() : null;

    private static Tap Linked(FrameworkElement content, string url, string label)
    {
        var link = new Tap { Content = content, HorizontalAlignment = HorizontalAlignment.Left };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(link, label);
        link.Click += (_, _) => Browse(url);
        return link;
    }

    private static Grid Aside(FrameworkElement mark, FrameworkElement text, double gap)
    {
        var line = new Grid { ColumnSpacing = gap };
        line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        line.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetColumn(text, 1);
        line.Children.Add(mark); line.Children.Add(text);
        return line;
    }

    private static Border SourceMark(string name, bool internalLink)
    {
        var shortName = name[(name.LastIndexOf('/') + 1)..].Trim();
        var hue = 0;
        foreach (var point in shortName.EnumerateRunes()) hue = (hue * 31 + point.Value) % 360;
        var text = Kit.Text(StringInfo.GetNextTextElement(shortName.Length == 0 ? "·" : shortName), Role.Caption, bold: true);
        text.Foreground = Paint.Mix($"search-source-{hue}-ink", dark => SourceColor(hue, dark ? .70 : .55, dark ? .80 : .34));
        text.HorizontalAlignment = HorizontalAlignment.Center; text.VerticalAlignment = VerticalAlignment.Center;
        return new Border
        {
            Width = 28, Height = 28, CornerRadius = Kit.Capsule(28), VerticalAlignment = VerticalAlignment.Center,
            Background = internalLink ? Paint.Brush("paper") : Paint.Mix($"search-source-{hue}-fill", dark => SourceColor(hue, dark ? .30 : .60, dark ? .20 : .94)),
            BorderBrush = internalLink ? Paint.Brush("line") : Paint.Mix($"search-source-{hue}-line", dark => SourceColor(hue, dark ? .25 : .40, dark ? .30 : .86)),
            BorderThickness = new Thickness(1),
            Child = internalLink ? new Image { Width = 18, Height = 18, Source = new BitmapImage(new Uri(Path.Combine(AppContext.BaseDirectory, "Assets", "logo.png"))) } : text
        };
    }

    private static Windows.UI.Color SourceColor(int hue, double saturation, double lightness)
    {
        var chroma = saturation * Math.Min(lightness, 1 - lightness);
        byte Channel(double offset)
        {
            var k = (offset + hue / 30.0) % 12;
            return (byte)Math.Round(255 * (lightness - chroma * Math.Max(-1, Math.Min(Math.Min(k - 3, 9 - k), 1))));
        }
        return Windows.UI.Color.FromArgb(255, Channel(0), Channel(8), Channel(4));
    }

    private static Border TypeBadge(string type, bool standalone = false)
    {
        var text = Kit.Text(type, Role.Caption, "muted", bold: true); text.FontSize = 11;
        return new Border
        {
            Child = text, CornerRadius = new CornerRadius(4), Padding = new Thickness(4, 1, 4, 1),
            VerticalAlignment = standalone ? VerticalAlignment.Top : VerticalAlignment.Center,
            Margin = standalone ? new Thickness(0, 3, 0, 0) : new Thickness(0),
            BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(standalone ? 1 : 0),
            Background = standalone ? Paint.Clear : Paint.Brush("surfaceSunken"),
        };
    }

    private static void Browse(string url) => App.OpenLink(url);

    private RoomIndex? roomIndex;
    private Rooms? reader;
    private readonly Dictionary<string, RoomDay?> roomDays = new();

    private (bool Busy, string Text)? RoomSaid(string id)
    {
        var now = Moment.Now();
        if (reader is null || !roomDays.TryGetValue(Clock.Text(now.Date), out var day)) { LoadRooms(now.Date); return null; }
        if (day is null) return null;
        var state = reader.At(day, id, now.Min);
        return (state.Busy, state.Busy ? $"上课至 {Clock.Hm(state.Until)}" : $"空闲至 {Clock.Hm(state.Until)}");
    }

    private bool loadingRooms;
    private string? roomFailure;
    private async void LoadRooms(DateOnly date)
    {
        if (loadingRooms || roomFailure is not null || campus.Repository is not { } repo) return;
        loadingRooms = true;
        try
        {
            var index = roomIndex;
            if (index is null)
            {
                var source = await repo.Rooms();
                index = source with { Rooms = source.Rooms.Where(World.Rooms.Classroom).ToList() };
            }
            var day = roomDays.GetValueOrDefault(Clock.Text(date));
            if (!roomDays.ContainsKey(Clock.Text(date))) day = await repo.RoomDay(Clock.Text(date));
            if (ReferenceEquals(repo, campus.Repository))
            {
                roomIndex = index; reader ??= new Rooms(campus.Periods);
                roomDays[Clock.Text(date)] = day;
            }
        }
        catch (Exception error) when (error is HttpRequestException or IOException or System.Text.Json.JsonException)
        { if (ReferenceEquals(repo, campus.Repository)) roomFailure = "教室数据暂时无法读取，请联网后重试"; }
        finally { loadingRooms = false; }
        Draw();
    }

    /** Every classroom at a moment, by building and floor, how long each stays free. */
    private void Rooms()
    {
        var now = Moment.Now();
        var at = roomsAt ?? now;
        if (reader is null || roomIndex is null || !roomDays.TryGetValue(Clock.Text(at.Date), out var day))
        {
            if (roomFailure is not null)
            {
                body.Children.Add(Pages.Feedback(roomFailure, () => { roomFailure = null; Draw(); }));
            }
            else
            {
                body.Children.Add(Pages.Feedback("正在加载教室安排…"));
                LoadRooms(at.Date);
            }
            return;
        }
        var when = new WrapRow { Gap = 10, Margin = new Thickness(0, 16, 0, 0) };
        when.Children.Add(Kit.Button("前一天", () => { roomsAt = new Moment(at.Date.AddDays(-1), at.Min); Draw(); }, Icons.Back, iconOnly: true));
        var time = Kit.Text(Clock.Hm(at.Min), Role.Title); time.VerticalAlignment = VerticalAlignment.Center; when.Children.Add(time);
        var date = Kit.Text($"{(at.Date == now.Date ? "今天" : Clock.Weekdays[Clock.Weekday(at.Date)])} {Clock.DateLabel(at.Date)}", Role.Label, "muted"); date.VerticalAlignment = VerticalAlignment.Center; when.Children.Add(date);
        when.Children.Add(Kit.Button("后一天", () => { roomsAt = new Moment(at.Date.AddDays(1), at.Min); Draw(); }, Icons.Chevron, iconOnly: true));
        if (roomsAt is not null) when.Children.Add(Kit.Button("现在", () => { roomsAt = null; Draw(); }));
        body.Children.Add(when);
        var filters = new WrapRow { Gap = 16, RowGap = 4, Margin = new Thickness(0, 10, 0, 0) };
        var current = campus.Periods.FirstOrDefault(p => Clock.Minutes(p.Start) <= at.Min && at.Min < Clock.Minutes(p.End));
        // During a class, the current minute and the start of that period are distinct choices.
        var periods = campus.Periods.Select(p => new Option(p.Start, $"第 {p.Period} 节", $"{p.Start}–{p.End}")).ToList();
        filters.Children.Add(Kit.TextPicker("节次", periods,
            current != null && Clock.Minutes(current.Start) == at.Min ? current.Start : null,
            start => { roomsAt = new Moment(at.Date, Clock.Minutes(start)); Draw(); },
            search: ("搜索节次或时间", "没有匹配的节次"), placeholder: current == null ? "选择节次" : $"第 {current.Period} 节"));
        filters.Children.Add(Kit.TextFilter(Campuses.Select(name => (name, name)).ToList(), roomsCampus,
            name => { roomsCampus = name; roomsBuilding = null; Draw(); }, "校区"));
        var collator = StringComparer.Create(new System.Globalization.CultureInfo("zh-CN"), System.Globalization.CompareOptions.NumericOrdering);
        var groups = roomIndex.Rooms.Where(r => r.Campus == roomsCampus && day != null)
            .GroupBy(r => r.Building).OrderBy(g => g.Key, collator).Select(group =>
            {
                var states = group.Select(r => (Room: r, State: reader.At(day, r.Id, at.Min))).ToList();
                return (group.Key, States: states, Free: states.Count(s => !s.State.Busy));
            }).ToList();
        if (groups.Count > 0)
        {
            if (!groups.Any(group => group.Key == roomsBuilding)) roomsBuilding = null;
            filters.Children.Add(Kit.TextPicker("教学楼", [new Option("*", "全部教学楼"),
                .. groups.Select(g => new Option(g.Key, g.Key, $"{g.Free} / {g.States.Count} 间空闲"))],
                roomsBuilding ?? "*", key => { roomsBuilding = key == "*" ? null : key; Draw(); },
                search: ("搜索教学楼", "没有匹配的楼")));
        }
        filters.Children.Add(Kit.TextFilter([("free", "只看空教室"), ("all", "全部教室")], roomsAll ? "all" : "free",
            key => { roomsAll = key == "all"; Draw(); }, "教室状态"));
        body.Children.Add(filters);
        if (day is null) { body.Children.Add(Pages.Empty(Copy.World("roomDayUnknown"))); return; }
        if (groups.Count == 0) { body.Children.Add(Pages.Empty("这个校区暂无教室安排")); return; }
        foreach (var group in groups.Where(g => roomsBuilding is null || g.Key == roomsBuilding))
        {
            var states = group.States;
            var head = new Grid { Margin = new Thickness(0, 22, 0, 8), Padding = new Thickness(0, 0, 0, 6), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) };
            head.ColumnDefinitions.Add(new ColumnDefinition()); head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var name = Kit.Text(group.Key, Role.Body, bold: true); name.FontSize = 17; head.Children.Add(name);
            var count = new TextBlock { FontSize = 12.5, Foreground = Paint.Brush("muted"), VerticalAlignment = VerticalAlignment.Bottom };
            count.Inlines.Add(new Run { Text = group.Free.ToString(), Foreground = Paint.Brush("free"), FontWeight = FontWeights.SemiBold });
            count.Inlines.Add(new Run { Text = $" / {states.Count} 间空闲" });
            Grid.SetColumn(count, 1); head.Children.Add(count);
            body.Children.Add(head);
            foreach (var floor in states.GroupBy(s => s.Room.Floor).OrderBy(f => f.Key, collator))
            {
                var visible = floor.Where(s => roomsAll || !s.State.Busy).OrderBy(s => s.Room.Number, collator).ToList();
                if (visible.Count == 0) continue;
                var row = new Grid { ColumnSpacing = 10, Margin = new Thickness(0, 0, 0, 6) };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(18) }); row.ColumnDefinitions.Add(new ColumnDefinition());
                var fn = Kit.Text(floor.Key, Role.Caption, "faint"); fn.Margin = new Thickness(0, 9, 0, 0); row.Children.Add(fn);
                var tiles = new WrapRow { Gap = 4 };
                foreach (var (room, state) in visible)
                {
                    var tile = Kit.Column(0, Kit.Text(room.Number, Role.Label, state.Busy ? "faint" : "ink", bold: !state.Busy), Kit.Text(state.Busy ? "有课" : $"到 {Clock.Hm(state.Until)}", Role.Caption, state.Busy ? "faint" : "muted"));
                    ((TextBlock)tile.Children[1]).FontSize = 11;
                    var ground = state.Tier switch { "long" => Paint.Faded("free", .26), "mid" => Paint.Faded("free", .14), "short" => Paint.Faded("free", .06), _ => Paint.Brush("paper") };
                    var tap = new Tap(ground, Paint.Brush("surfaceSunken")) { Content = tile, MinWidth = 76, Padding = new Thickness(8, 7, 8, 7), CornerRadius = new CornerRadius(6), BorderBrush = state.Busy || state.Tier == "other" ? Paint.Brush("line") : Paint.Clear, BorderThickness = new Thickness(1) };
                    Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, room.Number);
                    var id = Uri.EscapeDataString(room.Id);
                    var link = Names.Placed(room.Id)
                        ? $"/map/?place={id}&t={Clock.Text(at.Date)}T{Clock.Hm(at.Min)}"
                        : $"/?who=room:{id}&scale=day&t={Clock.Text(at.Date)}";
                    tap.Click += (_, _) => App.OpenLink(link);
                    tiles.Children.Add(tap);
                }
                Grid.SetColumn(tiles, 1); row.Children.Add(tiles);
                body.Children.Add(row);
            }
        }
    }
}
