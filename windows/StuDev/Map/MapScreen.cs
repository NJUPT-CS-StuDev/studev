// The map: pick a moment, unfold campus > building > floor > room. Free rooms, places and walking routes live here.
// The existing panel, labels and time ruler over the shared native campus scene.
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Map;


public sealed partial class MapScreen : Screen
{
    private const double Flat = .14;
    private const int RulerStart = 7 * 60, RulerEnd = 22 * 60;
    private readonly Campus campus = Campus.Shared;
    private readonly MapSurface surface = new();
    private readonly Canvas labels = new() { IsHitTestVisible = true };
    private readonly StackPanel sheet = new();
    private readonly StackPanel floorsBar = new() { Spacing = 0 };
    private Space? space;
    private Repository? snapshot;
    private CampusModel? model;
    private RoomIndex? roomIndex;
    private Dictionary<string, Room> roomById = new();
    private World.Rooms? reader;
    private RoomDay? day;
    private string? dayDate;
    private int dayRequest;
    private Kernels.Wayfind.Router? router;
    private Moment moment = Moment.Now();
    private bool isNow = true;
    private string? placeId, navId, origin;
    private int? floor;
    private string mode = "walk";
    private List<JsonNode> routes = [];
    private int chosen;
    private string? notice;
    private double[]? me;
    private bool styled;
    private string? openBuilding;
    private WalkingFloor? walkingFloor;
    private (string? Building, int? Level)? inspectedBeforeWalking;
    private double flattened = 1;
    private Ball ball = null!;
    private readonly List<(FrameworkElement El, double[] At, LabelRule Rule, string Id, bool Place)> buildingLabels = [];
    private readonly Dictionary<string, TextBlock> teachingBadges = new(StringComparer.Ordinal);
    private readonly List<(FrameworkElement El, double[] At, double[] Box, bool Picked, double Min)> roomLabels = [];
    private List<ContextLabel> context = [];
    private readonly List<ContextText> contextLabels = [];
    private string? sceneClock;
    private string? roomKey;
    private uint labelGeneration;


    public MapScreen(Action chooseView)
    {
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(360) });
        ColumnDefinitions.Add(new ColumnDefinition());
        RowDefinitions.Add(new RowDefinition());
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(0) });
        var panel = new Border { Background = Paint.Brush("paper"), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 1, 0), Child = new ScrollViewer { Content = sheet, VerticalScrollBarVisibility = ScrollBarVisibility.Auto } };
        Children.Add(panel);
        var stage = new Grid { Background = Paint.Brush("surfaceSunken") };
        stage.Children.Add(surface);
        stage.Children.Add(labels);
        // Labels of rooms near the edge stay inside the map, never over the panel.
        stage.SizeChanged += (_, e) => stage.Clip = new RectangleGeometry { Rect = new Windows.Foundation.Rect(0, 0, e.NewSize.Width, e.NewSize.Height) };
        var controls = new StackPanel { Spacing = 10, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 16, 16, 0) };
        ball = new Ball(Steer, Square, () => steering = null) { HorizontalAlignment = HorizontalAlignment.Center };
        controls.Children.Add(ball);
        var views = Round(Copy.World("modeLabel"), "M1,6 L10,1 19,6 10,11 Z M1,10 L10,15 19,10 M1,14 L10,19 19,14", chooseView);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(views, "world-views");
        controls.Children.Add(views);
        controls.Children.Add(new Border { Child = floorsBar, CornerRadius = new CornerRadius(8), Background = Paint.Brush("paper"), Translation = new System.Numerics.Vector3(0, 0, 6), Shadow = new ThemeShadow() });
        controls.Children.Add(Round("我的位置", "M13,10 A3,3 0 1 1 7,10 A3,3 0 1 1 13,10 Z M17.5,10 A7.5,7.5 0 1 1 2.5,10 A7.5,7.5 0 1 1 17.5,10 Z", () => _ = Locate()));
        var controlsScroll = new ScrollViewer { Content = controls, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
        stage.SizeChanged += (_, e) => controlsScroll.MaxHeight = Math.Max(0, e.NewSize.Height);
        stage.Children.Add(controlsScroll);
        var search = new Tap(Paint.Brush("paper"), Paint.Brush("surfaceSunken")) { Content = Kit.Line(8, Kit.Icon(Icons.Magnifier, 16, "muted", 20), Kit.Text("搜索地点或教室", Role.Label, "muted")), Padding = new Thickness(14, 9, 18, 9), CornerRadius = new CornerRadius(20),
            HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(16), Translation = new System.Numerics.Vector3(0, 0, 8), Shadow = new ThemeShadow() };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(search, "搜索地点或教室");
        search.Click += (_, _) => App.OpenLink("/search/?scope=place");
        stage.Children.Add(search);
        var credit = Kit.Text("© OpenStreetMap 贡献者 · njupt-map", Role.Caption, "faint"); credit.FontSize = 10.5; credit.HorizontalAlignment = HorizontalAlignment.Right; credit.VerticalAlignment = VerticalAlignment.Bottom; credit.Margin = new Thickness(0, 0, 10, 6);
        stage.Children.Add(credit);
        Grid.SetColumn(stage, 1); Children.Add(stage);
        SizeChanged += (_, e) =>
        {
            var compact = e.NewSize.Width < 800;
            ColumnDefinitions[0].Width = compact ? new GridLength(1, GridUnitType.Star) : new GridLength(360);
            ColumnDefinitions[1].Width = compact ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
            RowDefinitions[0].Height = new GridLength(compact ? 3 : 1, GridUnitType.Star);
            RowDefinitions[1].Height = compact ? new GridLength(2, GridUnitType.Star) : new GridLength(0);
            Grid.SetColumn(stage, compact ? 0 : 1);
            Grid.SetRow(panel, compact ? 1 : 0);
            panel.BorderThickness = compact ? new Thickness(0, 1, 0, 0) : new Thickness(0, 0, 1, 0);
        };
        surface.SizeChanged += (_, _) => labelGeneration++;
        surface.Shown += Place;
        surface.Shown += _ => { if (surface.Shot is { } shot) ball.Show(shot.Bearing, shot.Pitch); };
        surface.Tapped2 += point => _ = Tap(point);
        surface.WalkingFloorChanged += UpdateWalkingFloor;
        surface.Failed += _ => { mapLoadFailed = true; styled = false; Draw(); };
        Paint.Turned += () => { Repaint(); Draw(); };
        campus.Changed += () => DispatcherQueue.TryEnqueue(() => _ = Load());
        _ = Load();
        Draw();
    }

    private static Tap Round(string label, string icon, Action act)
    {
        var tap = new Tap(Paint.Brush("paper"), Paint.Brush("surfaceSunken")) { Content = Kit.Icon(icon, 20, "ink", 20, 1.6), Width = 40, Height = 40, CornerRadius = new CornerRadius(20), Translation = new System.Numerics.Vector3(0, 0, 6), Shadow = new ThemeShadow() };
        ((FrameworkElement)tap.Content).HorizontalAlignment = HorizontalAlignment.Center; ((FrameworkElement)tap.Content).VerticalAlignment = VerticalAlignment.Center;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, label); ToolTipService.SetToolTip(tap, label);
        tap.Click += (_, _) => act();
        return tap;
    }

    public override void Shown(object? argument)
    {
        switch (argument)
        {
            case Uri address:
                var query = System.Web.HttpUtility.ParseQueryString(address.Query);
                placeId = query["place"]; navId = query["nav"]; origin = query["from"];
                mode = query["mode"] == "bike" ? "bike" : "walk";
                floor = int.TryParse(query["f"], out var level) ? level : null;
                if (DateTime.TryParse(query["t"], System.Globalization.CultureInfo.InvariantCulture, out var at)) { moment = new Moment(DateOnly.FromDateTime(at), at.Hour * 60 + at.Minute); isNow = false; }
                else { moment = Moment.Now(); isNow = true; }
                break;
            case ValueTuple<string, string> { Item1: "place" } place: placeId = place.Item2; navId = null; origin = null; floor = null; break;
            case ValueTuple<string, string> { Item1: "nav" } nav: navId = nav.Item2; placeId = null; origin = null; mode = "walk"; break;
        }
        Draw(); _ = Load(); _ = Scene();
    }

    // ——— the world ———
    private bool loading;
    private bool mapLoadFailed;
    private async Task Load()
    {
        if (loading || campus.Repository is not { } repo) return;
        if (snapshot?.Release == repo.Release) return;
        loading = true;
        mapLoadFailed = false;
        Draw();
        var complete = false;
        try
        {
            var mapChanged = !styled || space is null || snapshot?.Release.MapBase != repo.Release.MapBase
                || snapshot?.Release.Twin != repo.Release.Twin;
            var places = Space.LoadWithSources(repo);
            var shape = repo.Bytes($"space/{Product.Campus}/model.json");
            var index = repo.Rooms();
            var assets = mapChanged ? TwinAssets.Load(repo) : null;
            if (assets is null) await Task.WhenAll(places, shape, index);
            else await Task.WhenAll(places, shape, index, assets);
            var source = places.Result;
            var parsedModel = JsonSerializer.Deserialize(shape.Result, FactsJson.Default.CampusModel)
                ?? throw new InvalidDataException("校园楼层模型为空。");
            var nextRouter = mapChanged ? new Kernels.Wayfind.Router(source.Space.Network) : null;
            space = source.Space; model = parsedModel; roomIndex = index.Result;
            roomById = roomIndex.Rooms.Where(r => Names.Placed(r.Id)).ToDictionary(r => r.Id);
            reader = new World.Rooms(campus.Periods);
            dayDate = null; day = null; ++dayRequest; roomKey = null;
            if (!mapChanged)
            {
                await LoadDay(repo); Labels(); RoomWindows(); await Scene(); snapshot = repo; complete = true; return;
            }
            router?.Dispose(); router = nextRouter;
            styled = false; sceneClock = null; openBuilding = null; flattened = 1;
            walkingFloor = null; inspectedBeforeWalking = null;
            await surface.Ready;
            var teach = space.ById.GetValueOrDefault(Product.Opens)?.Centre
                ?? throw new InvalidDataException($"the map data has no {Product.Opens}");
            var twin = assets!.Result;
            surface.Attach(twin, new CameraOptions([teach[0] + .0006, teach[1] - .0002], 16.05, -24, 52), SceneTime(),
                source.Entities, shape.Result, source.Network);
            context = twin.Labels;
            MapProof.Note("assets", new JsonObject { ["labels"] = context.Count, ["release"] = repo.Release.Version,
                ["wayfind"] = repo.Release.Formats.Wayfind, ["manifest"] = repo.Release.Twin.Manifest.Sha256,
                ["pack"] = repo.Release.Twin.Pack.Sha256 });
            styled = true;
            Labels();
            await LoadDay(repo);
            Counts();
            RoomWindows();
            Repaint();
            await Scene();
            snapshot = repo; complete = true;
        }
        catch (Exception error) when (error is HttpRequestException or IOException or JsonException or InvalidDataException or InvalidOperationException
            or DllNotFoundException or EntryPointNotFoundException or System.Runtime.InteropServices.COMException)
        {
            MapProof.Note("loadError", new JsonObject { ["error"] = error.GetType().Name, ["detail"] = error.Message });
            mapLoadFailed = true; styled = false;
        }
        finally { loading = false; Draw(); if (complete && campus.Repository?.Release != snapshot?.Release) _ = Load(); }
    }

    private async Task LoadDay(Repository? source = null)
    {
        if ((source ?? snapshot ?? campus.Repository) is not { } repo || roomIndex is null) return;
        var date = Clock.Text(moment.Date);
        if (dayDate == date && day is not null) return;
        var request = ++dayRequest;
        dayDate = date;
        day = null;
        Counts(); FloorButtons(openBuilding); Draw();
        if (openBuilding is not null) await PaintRooms();
        RoomDay? loaded;
        try { loaded = await repo.RoomDay(roomIndex.Term, date); }
        catch (Exception error) when (error is HttpRequestException or IOException or JsonException or OperationCanceledException) { loaded = null; }
        if (request == dayRequest)
        {
            day = loaded;
            MapProof.Note("roomDay", new JsonObject { ["date"] = date, ["loaded"] = loaded is not null });
        }
    }

    private static string Hex(Windows.UI.Color c) => $"#{c.R:X2}{c.G:X2}{c.B:X2}";
    private string Scene(string key) => Hex(Paint.Scene(key, Paint.Dark));

    private async void Repaint()
    {
        if (!styled) return;
        surface.SetGrade(Paint.Dark);
        foreach (var (el, _, _, _, _) in buildingLabels) Dress((FrameworkElement)((Tap)el).Tag);
        foreach (var label in contextLabels) label.Repaint(Paint.Scene("label", Paint.Dark), Paint.Scene("halo", Paint.Dark));
        if (openBuilding is not null) await PaintRooms();
    }

    private string SceneTime() => FormattableString.Invariant($"{Clock.Text(moment.Date)}T{moment.Min / 60:00}:{moment.Min % 60:00}:00+08:00");
    private void ApplyMoment()
    {
        var value = SceneTime();
        if (styled && value != sceneClock) { surface.SetTime(value); sceneClock = value; surface.ProofCapture("time"); }
    }

    private void RoomWindows()
    {
        if (!styled || reader is null || roomIndex is null) return;
        var key = SceneTime() + (day is null ? "/unknown" : $"/{day.Date}");
        if (key == roomKey) return;
        var states = new JsonArray();
        if (day is not null)
            foreach (var room in roomIndex.Rooms.Where(r => r.Campus == Product.Campus && World.Rooms.Classroom(r)))
            {
                var state = reader.At(day, room.Id, moment.Min);
                states.Add((JsonNode)new JsonObject { ["id"] = room.Id, ["state"] = state.Busy ? 3 : 2 });
            }
        surface.SetRoomStates(states);
        if (MapProof.Enabled) MapProof.Note("rooms", new JsonObject { ["known"] = states.Count, ["busy"] = states.Count(s => (int?)s?["state"] == 3) });
        roomKey = key;
    }

    // ——— labels standing over the buildings ———
    private void Labels()
    {
        if (space is null || model is null) return;
        labels.Children.Clear(); buildingLabels.Clear(); teachingBadges.Clear(); roomLabels.Clear(); contextLabels.Clear();
        labelGeneration++;
        if (meDot is not null) labels.Children.Add(meDot);
        var teaching = roomIndex!.Rooms.Where(World.Rooms.Classroom).GroupBy(r => $"{r.Campus}/{r.Building}")
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        foreach (var building in model.Buildings)
        {
            if (space.ById.GetValueOrDefault(building.Id) is not { } place || place.Names.FirstOrDefault() is not { } name) continue;
            var rooms = teaching.GetValueOrDefault(building.Id);
            var teach = rooms > 0;
            var rule = LabelRules.Of(place, space.ById, teach)!;
            var el = LabelElement(name, teach ? "teach" : rule.Priority > 1 ? "minor" : "", building.Id, rooms);
            buildingLabels.Add((el, Centre(building.Geometry), rule, building.Id, false));
        }
        var modelLabels = buildingLabels.Select(label => label.Id).ToHashSet(StringComparer.Ordinal);
        foreach (var place in space.Places)
            if (!modelLabels.Contains(place.Id) && place.Centre is not null
                && place.Names.FirstOrDefault() is { } name && LabelRules.Of(place, space.ById) is { } rule)
                buildingLabels.Add((LabelElement(name, "minor", place.Id, 0), place.Centre, rule, place.Id, true));
        foreach (var label in context)
        {
            var text = new ContextText(label);
            text.Repaint(Paint.Scene("label", Paint.Dark), Paint.Scene("halo", Paint.Dark));
            labels.Children.Add(text.View);
            contextLabels.Add(text);
        }
        Counts();
    }

    /** Labels from the scene manifest, with the existing zoom thresholds, colours and 1.3 DIP halo. */
    private sealed class ContextText(ContextLabel label)
    {
        private static readonly FontFamily Family = new("Microsoft YaHei");
        private readonly SolidColorBrush words = new(), halo = new();
        private readonly RotateTransform rotation = new();
        private double size = -1;
        internal ContextLabel Label { get; } = label;
        internal Grid View { get; } = new() { Visibility = Visibility.Collapsed, IsHitTestVisible = false };
        internal double MinZoom => Label.Kind switch { "water" => 13.5, "way" or "green" => 14, "surface" => 15, _ => 15.5 };
        internal void Repaint(Windows.UI.Color textColour, Windows.UI.Color haloColour) { words.Color = textColour; halo.Color = haloColour; }
        internal void Size(double zoom)
        {
            var next = Label.Kind == "way" ? 10 + 2.5 * Math.Clamp((zoom - 14) / 4, 0, 1) : 11;
            if (Math.Abs(next - size) < .04) return;
            size = next;
            if (View.Children.Count == 0)
            {
                // WinUI text has no glyph outline; these translations approximate the existing halo without a new package.
                foreach (var (x, y) in new (double, double)[] { (1.3, 0), (-1.3, 0), (0, 1.3), (0, -1.3), (0, 0) })
                {
                    var t = new TextBlock { Text = Label.Text, FontFamily = Family, TextAlignment = TextAlignment.Center,
                        TextWrapping = TextWrapping.Wrap, IsHitTestVisible = false, Foreground = x == 0 && y == 0 ? words : halo };
                    if (x != 0 || y != 0)
                    {
                        t.RenderTransform = new TranslateTransform { X = x, Y = y };
                        Microsoft.UI.Xaml.Automation.AutomationProperties.SetAccessibilityView(t, Microsoft.UI.Xaml.Automation.Peers.AccessibilityView.Raw);
                    }
                    View.Children.Add(t);
                }
            }
            foreach (var child in View.Children.OfType<TextBlock>()) { child.FontSize = size; child.MaxWidth = size * 8; }
            View.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
        }
        internal void Rotate(double bearing)
        {
            if (View.RenderTransform is null) { View.RenderTransformOrigin = new Windows.Foundation.Point(.5, .5); View.RenderTransform = rotation; }
            rotation.Angle = bearing;
        }
    }

    private FrameworkElement LabelElement(string text, string kind, string id, int rooms)
    {
        FrameworkElement el;
        if (rooms > 0)
        {
            var words = new TextBlock { Text = text, FontSize = 12, FontWeight = FontWeights.SemiBold };
            var count = new TextBlock { FontSize = 12, FontWeight = FontWeights.SemiBold, TextAlignment = TextAlignment.Right };
            Microsoft.UI.Xaml.Documents.Typography.SetNumeralAlignment(count, FontNumeralAlignment.Tabular);
            // Allocate the counter from the room index, once. Loading a day or changing the number
            // must not change the layout or remove the building name from the automation tree.
            count.Text = new string('8', rooms.ToString(System.Globalization.CultureInfo.InvariantCulture).Length);
            count.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
            count.Width = Math.Ceiling(count.DesiredSize.Width);
            count.Text = "";
            teachingBadges.Add(id, count);
            el = new Border { Child = Kit.Line(4, words, count), Padding = new Thickness(8, 4, 8, 4),
                CornerRadius = new CornerRadius(6), BorderThickness = new Thickness(1), Tag = "teach" };
        }
        else el = new TextBlock { Text = text, FontSize = kind == "minor" ? 10.5 : 11.5, FontWeight = kind == "minor" ? FontWeights.Normal : FontWeights.Medium, Tag = kind };
        Dress(el);
        // A label is a button: tapped, clicked or invoked from the keyboard, it opens its place.
        var tap = new Tap { Content = el, Visibility = Visibility.Collapsed, Tag = el };
        tap.Click += (_, _) => Select(id);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, text);
        labels.Children.Add(tap);
        return tap;
    }

    /** A label's colours: dark words with a pale halo by day, pale words by night; teaching buildings on a card. */
    private static void Dress(FrameworkElement el)
    {
        if (el is Border card && card.Child is StackPanel row && row.Children[0] is TextBlock words)
        {
            card.Background = Paint.Brush("paper"); card.BorderBrush = Paint.Brush("line"); words.Foreground = Paint.Brush("ink");
            return;
        }
        if (el is TextBlock text) text.Foreground = new SolidColorBrush(Paint.Parse((string)text.Tag == "minor" ? (Paint.Dark ? "#8E9398" : "#8A8E94") : (Paint.Dark ? "#C4C7CB" : "#46494E")));
    }

    private void Counts()
    {
        if (reader is null || roomIndex is null) return;
        var free = new Dictionary<string, int>();
        if (day is not null) foreach (var room in roomIndex.Rooms.Where(World.Rooms.Classroom))
        {
            var key = $"{room.Campus}/{room.Building}";
            if (!reader.At(day, room.Id, moment.Min).Busy) free[key] = free.GetValueOrDefault(key) + 1; else free.TryAdd(key, 0);
        }
        foreach (var (id, badge) in teachingBadges)
        {
            var n = free.GetValueOrDefault(id);
            badge.Text = day is null ? "" : n.ToString(System.Globalization.CultureInfo.InvariantCulture);
            badge.Foreground = n > 0 ? Paint.Brush("free") : Paint.Brush("faint");
        }
    }

    private static double[] Centre(JsonElement geometry)
    {
        double w = double.MaxValue, s = double.MaxValue, e = double.MinValue, n = double.MinValue;
        void Walk(JsonElement node) { if (node.ValueKind == JsonValueKind.Array && node.GetArrayLength() > 0 && node[0].ValueKind == JsonValueKind.Number) { var x = node[0].GetDouble(); var y = node[1].GetDouble(); w = Math.Min(w, x); e = Math.Max(e, x); s = Math.Min(s, y); n = Math.Max(n, y); } else if (node.ValueKind == JsonValueKind.Array) foreach (var c in node.EnumerateArray()) Walk(c); }
        Walk(geometry.GetProperty("coordinates"));
        return [(w + e) / 2, (s + n) / 2, w, s, e, n];
    }

    /** Use the same court, terrain and floor heights as the frame; retain the existing label ranking and placement. */
    private uint roofProof = uint.MaxValue;
    private void Place(CameraShot camera)
    {
        if (!styled || buildingLabels.Count == 0) return;
        var zoom = camera.Zoom;
        var width = surface.ActualWidth; var height = surface.ActualHeight;
        var open = openBuilding is not null && HasFloors(openBuilding);
        var buildings = buildingLabels.OrderBy(l => l.Rule.Priority).ThenBy(l => l.Id, StringComparer.Ordinal).ToArray();
        var points = new List<MapAnchor>();
        int Add(MapAnchor anchor) { points.Add(anchor); return points.Count - 1; }
        var buildingAnchors = buildings.Select(l => Add(l.Place ? new MapAnchor(l.At)
            : new MapAnchor(l.At, Building: l.Id))).ToArray();
        // A view-independent location is available even while the roof chunk has not streamed.
        // Only overview teaching pins use it; room and contextual labels keep their depth test.
        var teachingPins = buildings.Select(l => !l.Place && walkingFloor is null
            && LabelPlacement.IsTeachingPin(l.Rule.Priority, open, zoom, camera.Pitch)).ToArray();
        // Keep batch indices fixed as the camera enters and leaves overview mode.
        var overviewAnchors = buildings.Select(l => !l.Place && l.Rule.Priority == 0
            ? Add(new MapAnchor(l.At)) : -1).ToArray();
        var roomAnchors = roomLabels.Select(l => (Centre: Add(new MapAnchor(l.At, .03, Floor: true)),
            First: Add(new MapAnchor([l.Box[0], l.Box[1]], .03, Floor: true)),
            Last: Add(new MapAnchor([l.Box[2], l.Box[3]], .03, Floor: true)))).ToArray();
        var contextAnchors = contextLabels.Select(item =>
        {
            var label = item.Label;
            var first = Add(new MapAnchor(label.At, label.At[2]));
            if (label.Bearing is not { } bearing) return (First: first, Last: -1);
            var radians = bearing * Math.PI / 180;
            var next = new[] { label.At[0] + Math.Sin(radians) * .00005 / Math.Cos(label.At[1] * Math.PI / 180),
                label.At[1] + Math.Cos(radians) * .00005 };
            return (First: first, Last: Add(new MapAnchor(next, label.At[2])));
        }).ToArray();
        var ownPosition = me is null ? -1 : Add(new MapAnchor(me));
        var drawn = surface.Project(points);
        var depth = surface.VisibilityForLabels();
        surface.CheckVisibility(labelGeneration, points);
        bool Visible(int index) => depth is not { } known || known.Generation != labelGeneration
            || index >= known.Visible.Length || known.Visible[index];
        var taken = new List<LabelBox>();
        var ownership = new LabelOwnership(surface.RenderedBuildingAt);
        bool PlaceLabel(FrameworkElement el, ScreenPoint p, bool teachingPin = false, string? teachingBuilding = null)
        {
            if (p.X < -40 || p.X > width + 40 || p.Y < 0 || p.Y > height)
            { el.Visibility = Visibility.Collapsed; return false; }
            el.Visibility = Visibility.Visible;
            // Even a visible element's DesiredSize can be stale after its contents change.
            el.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
            var (w, h) = (el.DesiredSize.Width, el.DesiredSize.Height);
            if (LabelPlacement.Find(p.X, p.Y, w, h, width, height, taken, teachingPin,
                    teachingBuilding is null ? null : (card, moved) => ownership.Accepts(teachingBuilding, card, moved)) is not { } slot)
            { el.Visibility = Visibility.Collapsed; return false; }
            taken.Add(slot.Box);
            Canvas.SetLeft(el, slot.Left); Canvas.SetTop(el, slot.Top);
            return true;
        }
        if (MapProof.Enabled && depth is { } roofDepth && roofDepth.Generation == labelGeneration && roofProof != labelGeneration)
        {
            roofProof = labelGeneration;
            var i = Array.FindIndex(buildings, l => l.Id == Product.Opens && !l.Place);
            if (i >= 0)
            {
                var index = buildingAnchors[i];
                var p = drawn[index];
                MapProof.Note("roof", new JsonObject { ["id"] = Product.Opens, ["batch"] = points.Count, ["visible"] = Visible(index),
                    ["x"] = p?.X, ["y"] = p?.Y, ["zoom"] = zoom });
            }
        }
        for (var i = 0; i < buildings.Length; i++)
        {
            var (el, _, rule, id, place) = buildings[i];
            var index = buildingAnchors[i];
            var pin = teachingPins[i];
            var point = drawn[pin ? overviewAnchors[i] : index];
            if (zoom < rule.MinZoom || (open && (id == openBuilding || place))
                || !LabelPlacement.KeepsAnchor(pin, Visible(index)) || point is not { } projected)
            { el.Visibility = Visibility.Collapsed; continue; }
            PlaceLabel(el, projected, pin, !place && rule.Priority == 0 ? id : null);
        }
        foreach (var i in Enumerable.Range(0, contextLabels.Count).OrderBy(i => contextLabels[i].Label.Tier))
        {
            var text = contextLabels[i];
            var el = text.View;
            var (a, b) = contextAnchors[i];
            if (zoom < text.MinZoom || !Visible(a) || drawn[a] is not { } basePoint
                || basePoint.X < -40 || basePoint.X > width + 40 || basePoint.Y < 0 || basePoint.Y > height)
            { el.Visibility = Visibility.Collapsed; continue; }
            text.Size(zoom);
            if (PlaceLabel(el, basePoint) && b >= 0 && drawn[b] is { } next)
            {
                var angle = Math.Atan2(next.Y - basePoint.Y, next.X - basePoint.X) * 180 / Math.PI;
                while (angle > 90) angle -= 180; while (angle < -90) angle += 180;
                text.Rotate(angle);
            }
        }
        for (var i = 0; i < roomLabels.Count; i++)
        {
            var (el, _, _, picked, min) = roomLabels[i];
            var index = roomAnchors[i];
            if (!Visible(index.Centre) || drawn[index.Centre] is not { } p
                || (!picked && (zoom < 17.4 || drawn[index.First] is not { } a || drawn[index.Last] is not { } b
                    || Math.Sqrt(Math.Pow(a.X - b.X, 2) + Math.Pow(a.Y - b.Y, 2)) * .62 < min)))
            { el.Visibility = Visibility.Collapsed; continue; }
            el.Visibility = Visibility.Visible; el.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
            Canvas.SetLeft(el, p.X - el.DesiredSize.Width / 2); Canvas.SetTop(el, p.Y - el.DesiredSize.Height / 2);
        }
        if (ownPosition >= 0 && meDot is not null)
        {
            if (drawn[ownPosition] is not { } p) { meDot.Visibility = Visibility.Collapsed; return; }
            Canvas.SetLeft(meDot, p.X - 7); Canvas.SetTop(meDot, p.Y - 7); meDot.Visibility = Visibility.Visible;
        }
    }
    private Ellipse? meDot;

    private async Task Tap(ScreenPoint point)
    {
        if (!styled) return;
        var hits = new[] { new ScreenPoint(0, 0), new ScreenPoint(-4, 0), new ScreenPoint(4, 0),
            new ScreenPoint(0, -4), new ScreenPoint(0, 4), new ScreenPoint(-4, -4), new ScreenPoint(4, -4), new ScreenPoint(-4, 4), new ScreenPoint(4, 4) }
            .Select(p => surface.Pick(new ScreenPoint(point.X + p.X, point.Y + p.Y))).Where(x => x.HasValue).Select(x => x!.Value).ToList();
        var room = hits.FirstOrDefault(x => x.Room is not null).Room;
        if (room is not null) { Select(room); return; }
        if (hits.Count > 0) { Select(hits[0].Building); return; }
        if (placeId is not null || navId is not null) { placeId = null; navId = null; floor = null; Draw(); await Scene(); }
    }
    private void Select(string id) { placeId = id; navId = null; floor = null; Draw(); _ = Scene(); }

    private bool HasFloors(string building) => model?.Floors.Keys.Any(k => k.StartsWith(building + "/")) == true;
    private List<int> FloorsOf(string building) => model?.Floors.Where(f => f.Key.StartsWith(building + "/")).Select(f => f.Value.Level).Order().ToList() ?? [];
    private Place? BuildingOf(Place? place)
    {
        while (place is not null && place.Kind != "building") place = place.Parent is { } p ? space!.ById.GetValueOrDefault(p) : null;
        return place;
    }
    private List<Room> TeachingRooms(string building) => roomIndex?.Rooms.Where(r => $"{r.Campus}/{r.Building}" == building && World.Rooms.Classroom(r)).ToList() ?? [];
    private RoomState? StateOf(string id) => reader?.At(day, id, moment.Min);

    /** Opens the selected building at a floor, or flies to the selected place; shows the routes. */
    private async Task Scene()
    {
        if (!styled || space is null || model is null) return;
        var selected = placeId is not null ? space.ById.GetValueOrDefault(placeId) : null;
        var building = BuildingOf(selected);
        var picked = selected?.Kind == "room" ? selected : null;
        if (navId is null && building is not null && HasFloors(building.Id))
        {
            var levels = FloorsOf(building.Id);
            floor = picked?.Floor is { } f && int.TryParse(f, out var pf) ? pf : floor is { } chosenFloor && levels.Contains(chosenFloor) ? chosenFloor : BestFloor(building.Id, levels);
            FloorButtons(building.Id);
            Draw();
            await Enter(building.Id, floor!.Value, picked?.Id);
        }
        else
        {
            UseInspectedFloor();
            FloorButtons(null);
            await Exit();
            var at = selected?.Centre ?? (building is not null ? Centre(model.Buildings.FirstOrDefault(b => b.Id == building.Id)?.Geometry ?? default) : null);
            if (at is not null && navId is null) surface.Move(new CameraOptions { Center = [at[0], at[1]], Zoom = 17.4, Padding = FitPadding(60, 50, 60, 70) });
        }
        await Routes();
        FloorButtons(building?.Id);
    }

    /** Camera fitting must leave a real viewport even while a desktop window is being resized. */
    private EdgeInsets FitPadding(double top, double right, double bottom, double left) => new(
        Math.Min(top, surface.ActualHeight / 4), Math.Min(right, surface.ActualWidth / 4),
        Math.Min(bottom, surface.ActualHeight / 4), Math.Min(left, surface.ActualWidth / 4));

    private int BestFloor(string building, List<int> levels)
    {
        if (day is null) return levels[0];
        var rooms = TeachingRooms(building); var best = levels[0]; var most = -1;
        foreach (var level in levels) { var free = rooms.Count(r => r.Floor == level.ToString() && StateOf(r.Id)?.Busy == false); if (free > most) { most = free; best = level; } }
        return best;
    }

    private void UpdateWalkingFloor(WalkingFloor? next)
    {
        if (!styled || model is null || space is null || next == walkingFloor) return;
        if (next is { } entered)
        {
            // A committed physical support opens the existing floor UI. Never
            // call Enter/Scene here: they fit the map and rebuild navigation.
            if (!model.Floors.ContainsKey($"{entered.Building}/{entered.Level}")) return;
            if (walkingFloor is null) inspectedBeforeWalking = (openBuilding, floor);
            walkingFloor = entered;
            openBuilding = entered.Building;
            floor = entered.Level;
            flattened = Flat;
            surface.SetPresentation(entered.Building, flattened);
            _ = PaintRooms();
            FloorButtons(entered.Building);
            Draw();
        }
        else if (walkingFloor is not null)
        {
            var previous = inspectedBeforeWalking;
            inspectedBeforeWalking = null;
            walkingFloor = null;
            _ = Exit();
            if (previous is { Building: { } building, Level: { } level } && model.Floors.ContainsKey($"{building}/{level}"))
            {
                openBuilding = building; floor = level; flattened = Flat;
                surface.SetPresentation(building, flattened);
                _ = PaintRooms();
            }
            else floor = null;
            FloorButtons(openBuilding);
            Draw();
        }
    }

    private void UseInspectedFloor()
    {
        walkingFloor = null;
        inspectedBeforeWalking = null;
    }

    private async Task Enter(string building, int level, string? picked)
    {
        // An explicit floor selection supersedes the temporary physical view.
        UseInspectedFloor();
        var shape = model!.Buildings.First(b => b.Id == building);
        var data = model.Floors.GetValueOrDefault($"{building}/{level}");
        var same = openBuilding == building;
        openBuilding = building;
        flattened = Flat;
        surface.SetPresentation(building, flattened);
        await PaintRooms(picked);
        var focus = picked is not null && data?.Rooms.FirstOrDefault(r => r.Id == picked) is { } room ? room.Geometry : shape.Geometry;
        var c = Centre(focus);
        var bearing = Bearing(shape.Geometry);
        var fitted = surface.Fit([c[2], c[3]], [c[4], c[5]], FitPadding(90, 80, 90, 110), bearing, 44, 19.1);
        var camera = (fitted ?? new CameraOptions([c[0], c[1]], 18, bearing, 44))
            with { Zoom = Math.Min(Math.Max(fitted?.Zoom ?? 18, 17.6), 19.1) };
        surface.Move(camera, same ? CameraUpdateMode.Ease : CameraUpdateMode.Fly, same ? 500 : 1050, 1.3);
    }

    private Task Exit()
    {
        if (openBuilding is null) return Task.CompletedTask;
        openBuilding = null;
        flattened = 1;
        surface.SetFloor(null);
        surface.SetPresentation(null, flattened);
        foreach (var (el, _, _, _, _) in roomLabels) labels.Children.Remove(el);
        roomLabels.Clear();
        labelGeneration++;
        return Task.CompletedTask;
    }

    private static double Bearing(JsonElement geometry)
    {
        var ring = geometry.GetProperty("type").GetString() == "Polygon" ? geometry.GetProperty("coordinates")[0] : geometry.GetProperty("coordinates")[0][0];
        // East and north at the footprint's own latitude, so a degree east weighs what a metre does there.
        var cosine = Math.Cos(ring[0][1].GetDouble() * Math.PI / 180); double best = 0, angle = 0;
        for (var i = 0; i < ring.GetArrayLength() - 1; i++)
        {
            var dx = (ring[i + 1][0].GetDouble() - ring[i][0].GetDouble()) * cosine; var dy = ring[i + 1][1].GetDouble() - ring[i][1].GetDouble();
            if (dx * dx + dy * dy > best) { best = dx * dx + dy * dy; angle = Math.Atan2(dx, dy) * 180 / Math.PI; }
        }
        var bearing = angle - 90;
        while (bearing > 90) bearing -= 180;
        while (bearing < -90) bearing += 180;
        return bearing;
    }

    /** The open floor's rooms in the colours of how long each stays free, and their numbers over them. */
    private Task PaintRooms(string? picked = null)
    {
        if (openBuilding is null || floor is null || model is null) return Task.CompletedTask;
        var shape = model.Buildings.First(b => b.Id == openBuilding);
        picked ??= placeId is not null && space!.ById.GetValueOrDefault(placeId)?.Kind == "room" ? placeId : null;
        var data = model.Floors.GetValueOrDefault($"{openBuilding}/{floor}");
        var night = Paint.Dark;
        string Colour(string tier) => Hex(Paint.Parse(RoomColour(tier, night)));
        var rooms = new JsonArray();
        var cores = new JsonArray();
        foreach (var (el, _, _, _, _) in roomLabels) labels.Children.Remove(el);
        roomLabels.Clear();
        labelGeneration++;
        foreach (var room in data?.Rooms ?? [])
        {
            var classroom = roomById.TryGetValue(room.Id!, out var r) && World.Rooms.Classroom(r);
            var tier = room.Id == picked ? "picked" : classroom && day is not null ? reader!.At(day, room.Id!, moment.Min).Tier : "other";
            rooms.Add((JsonNode)new JsonObject { ["id"] = room.Id, ["geometry"] = JsonNode.Parse(room.Geometry.GetRawText()), ["color"] = Colour(tier) });
            var place = space!.ById.GetValueOrDefault(room.Id!);
            var label = place?.Names.FirstOrDefault() ?? room.Id![(room.Id!.LastIndexOf('-') + 1)..];
            var text = new TextBlock { Text = label, FontSize = tier == "picked" ? 12 : 10.5, FontWeight = tier == "picked" ? FontWeights.SemiBold : FontWeights.Normal, IsHitTestVisible = false,
                Foreground = new SolidColorBrush(Paint.Parse(tier switch { "long" => night ? "#052A23" : "#FFFFFF", "busy" or "other" => night ? "#7D8186" : "#7E8389", "picked" => Hex(Paint.Of("paper", night)), _ => night ? "#C9F4EA" : "#0B5C4C" })) };
            FrameworkElement el = tier == "picked" ? new Border { Child = text, Background = Paint.Brush("ink"), Padding = new Thickness(7, 3, 7, 3), CornerRadius = new CornerRadius(5), IsHitTestVisible = false } : text;
            labels.Children.Add(el);
            var c = Centre(room.Geometry);
            roomLabels.Add((el, c, [c[2], c[3], c[4], c[5]], tier == "picked", 20));
        }
        foreach (var core in data?.Cores ?? [])
        {
            cores.Add((JsonNode)new JsonObject { ["kind"] = core.Kind ?? "other", ["geometry"] = JsonNode.Parse(core.Geometry.GetRawText()) });
            var text = new TextBlock { Text = core.Kind switch { "stairs" => "楼梯", "wc" => "卫生间", "lift" => "电梯", _ => "" }, FontSize = 9.5, Foreground = new SolidColorBrush(Paint.Parse("#8A8E94")), IsHitTestVisible = false };
            labels.Children.Add(text);
            var c = Centre(core.Geometry);
            roomLabels.Add((text, c, [c[2], c[3], c[4], c[5]], false, 22));
        }
        surface.SetFloor(new JsonObject { ["building"] = openBuilding, ["level"] = floor.Value,
            ["plate"] = JsonNode.Parse((data?.Plate ?? shape.Geometry).GetRawText()), ["rooms"] = rooms, ["cores"] = cores,
            ["shell"] = JsonNode.Parse(shape.Geometry.GetRawText()), ["heightM"] = shape.Height, ["levels"] = shape.Levels,
            ["modelColor"] = Scene("model"), ["slabColor"] = Scene("slab"), ["coreColor"] = "#E3E5E8" });
        var walked = walkingFloor is { } active && active.Building == openBuilding && active.Level == floor ? active.BaseM : null;
        surface.SetFloorView(1, 0, walked);
        surface.ProofCapture($"floor-{floor.Value}");
        MapProof.Note("floor", new JsonObject { ["building"] = openBuilding, ["level"] = floor.Value, ["rooms"] = rooms.Count, ["cores"] = cores.Count });
        return Task.CompletedTask;
    }

    private static string RoomColour(string tier, bool night)
    {
        var root = JsonDocument.Parse(File.ReadAllText(System.IO.Path.Combine(AppContext.BaseDirectory, "design", "tokens.json"))).RootElement.GetProperty("scene").GetProperty("room").GetProperty(night ? "night" : "day");
        return root.GetProperty(tier).GetString()!;
    }

    private void FloorButtons(string? building)
    {
        floorsBar.Children.Clear();
        if (building is null || !HasFloors(building) || navId is not null) { floorsBar.Visibility = Visibility.Collapsed; return; }
        floorsBar.Visibility = Visibility.Visible;
        var rooms = TeachingRooms(building);
        foreach (var level in FloorsOf(building).AsEnumerable().Reverse())
        {
            var on = level == floor;
            var free = rooms.Any(r => r.Floor == level.ToString() && day is not null && StateOf(r.Id)?.Busy == false);
            var words = Kit.Text(level.ToString(), Role.Label, on ? "paper" : "muted", bold: on); words.HorizontalAlignment = HorizontalAlignment.Center; words.VerticalAlignment = VerticalAlignment.Center;
            var face = new Grid(); face.Children.Add(words);
            if (free && !on) face.Children.Add(new Ellipse { Width = 4, Height = 4, Fill = Paint.Brush("free"), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 6, 6, 0) });
            var tap = new Tap(on ? Paint.Brush("ink") : Paint.Brush("paper"), on ? null : Paint.Brush("surfaceSunken")) { Content = face, Width = 36, Height = 34, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, floorsBar.Children.Count > 0 ? 1 : 0, 0, 0) };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, $"{level} 层");
            var chosenLevel = level; tap.Click += (_, _) => { placeId = building; floor = chosenLevel; Draw(); _ = Scene(); };
            floorsBar.Children.Add(tap);
        }
    }

    // ——— routes ———
    private Task Routes()
    {
        routes = [];
        if (!styled) return Task.CompletedTask;
        if (navId is not null && space?.ById.GetValueOrDefault(navId) is { } destination && router is not null)
        {
            if (origin is not null && !space.ById.ContainsKey(origin)) { notice = "没有找到出发地。"; UploadRoutes(); Draw(); return Task.CompletedTask; }
            JsonNode? from = origin is not null ? Routing.Endpoint(space.ById[origin], mode, space.ById) : me is not null ? new JsonObject { ["type"] = "position", ["position"] = new JsonArray(me[0], me[1]), ["level"] = 0 } : null;
            if (from is null)
            {
                notice = "请输入出发地，或点击定位按钮使用当前位置。";
                var at = destination.Centre ?? (BuildingOf(destination) is { } b && model!.Buildings.FirstOrDefault(x => x.Id == b.Id) is { } shape ? Centre(shape.Geometry) : null);
                if (at is not null)
                    surface.Move(new CameraOptions { Center = [at[0], at[1]], Zoom = 16.6, Pitch = 45 }, CameraUpdateMode.Fly, 900);
            }
            else
            {
                if (origin is not null && space.ById.GetValueOrDefault(origin) is { } source && (source.Id == destination.Id || Routing.SameBuilding(source, destination, space.ById))) { notice = null; UploadRoutes(); Draw(); return Task.CompletedTask; }
                var request = new JsonObject { ["origin"] = from, ["destination"] = Routing.Endpoint(destination, mode, space.ById), ["mode"] = mode, ["avoid_steps"] = false, ["max_snap_distance_m"] = 100, ["alternatives"] = 3 };
                try { routes = JsonNode.Parse(router.Route(request.ToJsonString()))!["routes"]!.AsArray().Select(r => r!).ToList(); notice = routes.Count > 0 ? null : "没有找到路线。"; }
                catch (Exception error) when (error is not OutOfMemoryException) { notice = origin is not null ? "没有找到路线。" : "当前位置离校园道路较远，请选择出发地。"; }
                chosen = Math.Min(chosen, Math.Max(0, routes.Count - 1));
            }
        }
        UploadRoutes();
        if (routes.Count > 0)
        {
            var line = routes[chosen]["geometry"]!.AsArray().Select(p => ((double)p![0]!, (double)p[1]!)).ToList();
            var flat = surface.Fit([line.Min(p => p.Item1), line.Min(p => p.Item2)],
                [line.Max(p => p.Item1), line.Max(p => p.Item2)], FitPadding(90, 90, 90, 90), 0, 0);
            var camera = new CameraOptions(flat?.Center, Math.Min((flat?.Zoom ?? 17) - .5, 18), 0, 45);
            surface.Move(camera, CameraUpdateMode.Fly, 1000);
        }
        Draw();
        return Task.CompletedTask;
    }
    private void UploadRoutes()
    {
        JsonObject Palette(bool night) => new() { ["line"] = Hex(Paint.Of("route", night)),
            ["casing"] = Hex(Paint.Of("routeCasing", night)), ["alternative"] = Hex(Paint.Of("routeAlternative", night)) };
        var lines = new JsonArray(routes.Select(r => (r["path"] ?? r["geometry"])!.DeepClone()).ToArray());
        surface.SetRoutes(lines, lines.Count == 0 ? 0 : chosen, new JsonObject { ["day"] = Palette(false), ["night"] = Palette(true),
            ["widths"] = new JsonObject { ["line"] = new JsonArray(6, 6), ["casing"] = new JsonArray(10, 10), ["alternative"] = new JsonArray(6, 6) } },
            followWhenNear: mode == "walk" && routes.Count > 0 && routes[chosen]["path"] is JsonArray);
        if (routes.Count > 0) surface.ProofCapture("route-" + mode);
        MapProof.Note("route", new JsonObject { ["count"] = routes.Count, ["chosen"] = chosen, ["mode"] = mode });
    }

    private async Task Locate()
    {
        try
        {
            var access = await Windows.Devices.Geolocation.Geolocator.RequestAccessAsync();
            if (access != Windows.Devices.Geolocation.GeolocationAccessStatus.Allowed) throw new UnauthorizedAccessException();
            var position = await new Windows.Devices.Geolocation.Geolocator { DesiredAccuracy = Windows.Devices.Geolocation.PositionAccuracy.High }.GetGeopositionAsync();
            me = [position.Coordinate.Point.Position.Longitude, position.Coordinate.Point.Position.Latitude];
            meDot ??= new Ellipse { Width = 14, Height = 14, Fill = Paint.Brush("position"), Stroke = new SolidColorBrush(Microsoft.UI.Colors.White), StrokeThickness = 2.5, IsHitTestVisible = false, Visibility = Visibility.Collapsed };
            if (!labels.Children.Contains(meDot)) labels.Children.Add(meDot);
            surface.Move(new CameraOptions { Center = [me[0], me[1]] });
            if (navId is not null) await Routes();
        }
        catch (Exception error) when (error is UnauthorizedAccessException or System.Runtime.InteropServices.COMException or TaskCanceledException)
        { notice = "无法获取当前位置。请在 Windows 设置中允许定位，或手动选择出发地。"; Draw(); }
    }

    /** Where a drag on the ball has turned the camera so far: taken from the camera when it starts, as the web's jumpTo. */
    private (double Bearing, double Pitch)? steering;
    private void Steer(double turn, double lean)
    {
        if (steering is null && surface.Shot is { } shot) steering = (shot.Bearing, shot.Pitch);
        if (steering is not { } at) return;
        var (bearing, pitch) = at;
        steering = (bearing + turn, Math.Clamp(pitch + lean, 0, openBuilding is not null ? 44 : 85));
        surface.Move(new CameraOptions { Bearing = steering.Value.Bearing, Pitch = steering.Value.Pitch }, CameraUpdateMode.Jump);
    }

    private void Square()
    {
        if (surface.Shot is not { } camera) return;
        var upright = camera.Pitch < 4 && Math.Abs(camera.Bearing) < 1;
        surface.Move(new CameraOptions { Bearing = 0, Pitch = upright ? (openBuilding is not null ? 44 : 52) : 0 }, CameraUpdateMode.Ease, 800);
    }

    private async void SetMoment(DateOnly date, int min)
    {
        var now = Moment.Now();
        moment = new Moment(date, min); isNow = date == now.Date && min == now.Min;
        ApplyMoment();
        await LoadDay();
        Counts();
        RoomWindows();
        if (openBuilding is not null) await PaintRooms();
        FloorButtons(openBuilding);
        Draw();
    }

    // ——— the panel ———
    private void Draw()
    {
        sheet.Children.Clear();
        sheet.Children.Add(RulerBox());
        var body = new StackPanel { Padding = new Thickness(20, 6, 20, 24) };
        sheet.Children.Add(body);
        if (mapLoadFailed)
        {
            body.Children.Add(Kit.Text(styled ? "地图更新未完成。" : "地图暂时无法加载。", Role.Label, "muted"));
            body.Children.Add(Kit.TextAction("重试", () => _ = Load(), Icons.Again));
            if (!styled) return;
        }
        if (!styled || space is null || model is null) { body.Children.Add(Kit.Text("正在加载地图…", Role.Label, "muted")); return; }
        void Row(string key, UIElement value, Action? open = null) => body.Children.Add(Kit.Row(key, value, open));
        UIElement Value(string text, string? small = null) { var v = Kit.Column(2, Kit.Text(text, Role.Label, wrap: true)); ((TextBlock)v.Children[0]).FontSize = 14; if (small is not null) v.Children.Add(Kit.Text(small, Role.Caption, "muted", wrap: true)); return v; }
        void Title(string text) { var t = Pages.SheetTitle(text); t.Margin = new Thickness(0, 10, 0, 4); body.Children.Add(t); }
        void Meta(string text) { var m = Kit.Text(text, Role.Label, "muted", wrap: true); m.Margin = new Thickness(0, 0, 0, 8); body.Children.Add(m); }
        void Buttons(params (string Label, Action Act, bool Go)[] buttons)
        {
            var grid = new Grid { ColumnSpacing = 8, Margin = new Thickness(0, 6, 0, 14) };
            for (var i = 0; i < buttons.Length; i++) { grid.ColumnDefinitions.Add(new ColumnDefinition()); var b = Kit.Action(buttons[i].Label, buttons[i].Act, buttons[i].Go); b.HorizontalAlignment = HorizontalAlignment.Stretch; Grid.SetColumn(b, i); grid.Children.Add(b); }
            body.Children.Add(grid);
        }
        var selected = placeId is not null ? space.ById.GetValueOrDefault(placeId) : null;
        var building = BuildingOf(selected);
        var picked = selected?.Kind == "room" ? selected : null;
        string Metres(double m) => m < 1000 ? $"{Math.Round(m / 10) * 10} 米" : $"{m / 1000:0.0} 公里";

        if (navId is not null && space.ById.GetValueOrDefault(navId) is { } destination)
        {
            var name = destination.Kind == "room" ? Names.Room(destination.Id) : Places.DisplayName(destination, space.ById);
            var route = routes.Count > chosen ? routes[chosen] : null;
            var sameAccess = origin is not null && space.ById.GetValueOrDefault(origin) is { } source && (source.Id == destination.Id || Routing.SameBuilding(source, destination, space.ById));
            if (sameAccess)
            {
                Title($"同在{Routing.Name(Routing.Building(destination, space.ById), space.ById)}");
                Meta($"起点：{Routing.Location(space.ById[origin!], space.ById)}");
                Meta($"目的地：{Routing.Location(destination, space.ById)}");
            }
            else
            {
                Title(route is not null ? $"{(mode == "walk" ? "步行" : "骑行")} {Routing.Duration((double)route["duration_s"]!)} · {Metres((double)route["distance_m"]!)}" : name);
                var entry = Routing.EntersOnFoot(destination, route, space.ById);
                Meta(entry || destination.Kind == "building" ? $"路线终点为{Routing.Name(Routing.Building(destination, space.ById), space.ById)}入口" : $"到 {name}");
                if (entry) Meta(Routing.Inside(destination, space.ById));
            }
            // Where from: one's position, or a place typed and picked, found as every place is found (Find.Places).
            var fromName = origin is not null && space.ById.GetValueOrDefault(origin) is { } start ? Routing.Name(start, space.ById) : null;
            var fromBox = Kit.Field(fromName ?? "", "从我的位置出发，或输入出发地", "出发地");
            var found = new StackPanel { Margin = new Thickness(0, 4, 0, 6) };
            fromBox.TextChanged += (_, _) =>
            {
                found.Children.Clear();
                var said = fromBox.Text.Trim();
                if (said.Length == 0 || said == fromName) return;
                foreach (var p in Find.Places(space.Places, said, 6).Where(p => p.Id != destination.Id))
                {
                    var row = Kit.Row("", Value(Places.DisplayName(p, space.ById), p.Category), () => { origin = p.Id; _ = Routes(); });
                    found.Children.Add(row);
                }
            };
            body.Children.Add(fromBox);
            body.Children.Add(found);
            if (origin is not null) { var mine = new Tap { Content = Kit.Text("从当前位置出发", Role.Label, "brand"), Margin = new Thickness(0, 0, 0, 10) }; mine.Click += (_, _) => { origin = null; _ = Routes(); }; body.Children.Add(mine); }
            var modes = Kit.Choice([("walk", "步行"), ("bike", "骑行")], mode, m => { mode = m; _ = Routes(); }); modes.Margin = new Thickness(0, 0, 0, 10);
            body.Children.Add(modes);
            if (routes.Count > 1)
                for (var i = 0; i < routes.Count; i++)
                {
                    var r = routes[i]; var index = i;
                    Row(Routing.Duration((double)r["duration_s"]!), Value(Metres((double)r["distance_m"]!), $"经 {Places.RouteText((string?)r["via"] ?? "")}"), () => { chosen = index; _ = Routes(); });
                }
            if (route is not null)
            {
                var steps = new StackPanel { Spacing = 6, Margin = new Thickness(0, 10, 0, 0) };
                var n = 1;
                foreach (var step in route["maneuvers"]!.AsArray())
                {
                    var line = new Grid { ColumnSpacing = 10 }; line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(18) }); line.ColumnDefinitions.Add(new ColumnDefinition());
                    line.Children.Add(Kit.Text($"{n++}", Role.Caption, "faint"));
                    var t = Kit.Text(Places.RouteText((string)step!["instruction"]!), Role.Label, wrap: true); Grid.SetColumn(t, 1); line.Children.Add(t);
                    steps.Children.Add(line);
                }
                body.Children.Add(steps);
            }
            if (Routing.InBuilding(destination, space.ById)) Buttons(("查看楼层", () => { navId = null; routes = []; placeId = destination.Id; floor = Routing.Floor(destination) is { } level && int.TryParse(level, out var number) ? number : null; _ = Scene(); Draw(); }, true));
            Buttons(("结束导航", () => { navId = null; routes = []; _ = Routes(); Draw(); }, false));
        }
        else if (picked is not null && building is not null)
        {
            var room = roomById.GetValueOrDefault(picked.Id);
            var state = room is not null && World.Rooms.Classroom(room) ? StateOf(picked.Id) : null;
            Title(Names.Room(picked.Id));
            Meta($"{building.Names.FirstOrDefault()} {floor} 层{(room?.Seats is { } seats ? $" · {seats} 座" : "")}{(room?.Kinds.FirstOrDefault() is { } kind ? $" · {System.Text.RegularExpressions.Regex.Replace(kind, "^(仙林|三牌楼|锁金)", "")}" : "")}");
            if (state is not null)
            {
                var said = day is null ? "暂无这一天的排课数据" : state.Busy ? $"{(state.Current is not null ? "上课中" : "使用中")}，到 {Clock.Hm(state.Until)}" : state.Minutes > 0 ? $"空闲至 {Clock.Hm(state.Until)}，剩余 {Clock.Duration(state.Minutes)}" : "空闲，今天没有其他课";
                var t = Kit.Text(said, Role.Body, state.Busy || day is null ? "muted" : "free", bold: true); t.Margin = new Thickness(0, 0, 0, 6); body.Children.Add(t);
            }
            Buttons(("去这里", () => { navId = picked.Id; placeId = null; _ = Scene(); Draw(); }, true));
            foreach (var use in state?.Occupants ?? [])
                Row($"{Clock.Hm(use.Start)}–{Clock.Hm(use.End)}", Value($"{Names.Course(use.Occupant.Course)}{(use.Occupant.Kind == "exam" ? " · 考试" : "")}", string.Join(" ", use.Occupant.Teachers) + (use.Occupant.Classes.Count > 0 ? $" · {string.Join(" ", use.Occupant.Classes.Take(2))}{(use.Occupant.Classes.Count > 2 ? " 等" : "")}" : "")));
            if (state is not null && day is not null && state.Occupants.Count == 0) Meta("今天没有排课");
        }
        else if (building is not null && HasFloors(building.Id))
        {
            var rooms = TeachingRooms(building.Id).Where(r => floor is null || r.Floor == floor.ToString()).ToList();
            Title($"{building.Names.FirstOrDefault()}{(floor is not null ? $" {floor} 层" : "")}");
            Buttons(("去这里", () => { navId = building.Id; placeId = null; _ = Scene(); Draw(); }, true));
            if (rooms.Count > 0 && day is null) Meta("暂无这一天的排课数据");
            else if (rooms.Count > 0)
            {
                var free = rooms.Select(r => (Room: r, State: StateOf(r.Id)!)).Where(x => !x.State.Busy).OrderByDescending(x => x.State.Minutes).ToList();
                var all = TeachingRooms(building.Id).Count(r => StateOf(r.Id)?.Busy == false);
                var sum = new TextBlock { FontSize = 13.5, Foreground = Paint.Brush("muted"), Margin = new Thickness(0, 4, 0, 6) };
                sum.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = free.Count.ToString(), Foreground = Paint.Brush("free"), FontWeight = FontWeights.SemiBold });
                sum.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = $" / {rooms.Count} 间空闲 · 全楼 {all} 间" });
                body.Children.Add(sum);
                foreach (var (room, state) in free)
                    Row(Names.RoomShort(room.Id), Value(state.Minutes > 0 ? $"空闲至 {Clock.Hm(state.Until)}" : "今天没课了", room.Seats is { } s ? $"{s} 座" : "座位数未知"), () => Select(room.Id));
                if (free.Count == 0) Meta("这一层目前没有空教室");
            }
            else
                foreach (var part in model.Floors.GetValueOrDefault($"{building.Id}/{floor}")?.Rooms ?? [])
                    if (space.ById.GetValueOrDefault(part.Id!) is { } p) Row("", Value(p.Names.FirstOrDefault() ?? p.Id), () => Select(p.Id));
        }
        else if (selected is not null)
        {
            Title(Places.DisplayName(selected, space.ById));
            if (selected.Category is not null) Meta(selected.Category);
            var now = CampusDay.Now();
            var status = Hours.At(selected.Hours, now.DayOfWeek == DayOfWeek.Sunday ? 7 : (int)now.DayOfWeek, now.Hour * 60 + now.Minute);
            if (status.Open != Open.Unknown) { var t = Kit.Text($"{Places.OpenLabel[status.Open]} · 今日 {status.Today}", Role.Label, status.Open == Open.Closed ? "muted" : "free", bold: true); t.Margin = new Thickness(0, 0, 0, 6); body.Children.Add(t); }
            Buttons(("去这里", () => { navId = selected.Id; placeId = null; _ = Scene(); Draw(); }, true));
            if (selected.Hours is { ValueKind: JsonValueKind.Object } hours && hours.TryGetProperty("week", out var week))
                for (var d = 1; d <= 7; d++)
                    Row(Clock.Weekdays[d], Value(week.TryGetProperty(d.ToString(), out var list) && list.GetArrayLength() > 0 ? string.Join("、", list.EnumerateArray().Select(w => $"{w[0].GetString()}–{w[1].GetString()}")) : "不开放"));
        }
        else
        {
            var head = Kit.Text("附近可去的地方", Role.Label, "muted", bold: true); head.Margin = new Thickness(0, 10, 0, 4); body.Children.Add(head);
            foreach (var item in Places.Recommendations(space.Places, Clock.Weekday(moment.Date), moment.Min, me ?? space.ById[Product.Campus].Centre!))
            {
                var name = Places.DisplayName(item.Place, space.ById);
                var information = Kit.Column(3, Kit.Text(name, Role.Body, wrap: true));
                var details = new WrapRow { Gap = 6 };
                if (item.Status.Open != Open.Unknown)
                {
                    var colour = item.Status.Open switch { Open.Open => "free", Open.Closing => "warning", _ => "faint" };
                    details.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 5, Height = 5, Fill = Paint.Brush(colour), VerticalAlignment = VerticalAlignment.Center });
                    details.Children.Add(Kit.Text(Places.OpenLabel[item.Status.Open], Role.Caption, colour));
                }
                if (item.Place.Category is { } category) details.Children.Add(Kit.Text(category, Role.Caption, "muted"));
                if (me is not null) details.Children.Add(Kit.Text(Metres(item.Distance), Role.Caption, "muted"));
                if (details.Children.Count > 0) information.Children.Add(details);
                Row("", information, () => Select(item.Place.Id));
            }
            if (day is not null && reader is not null && roomIndex is not null)
            {
                var count = roomIndex.Rooms.Where(World.Rooms.Classroom).Count(r => !reader.At(day, r.Id, moment.Min).Busy);
                Row("", Value($"{count} 间空教室"), () => App.Open("search", ("rooms", moment)));
            }
        }
        if (notice is not null)
        {
            var n = Kit.Text(notice, Role.Label, "warning", wrap: true); n.Margin = new Thickness(0, 12, 0, 0);
            body.Children.Add(n);
        }
    }

    /** The moment the map shows: its time large, its day, and the ruler of the campus day to drag along. */
    private FrameworkElement RulerBox()
    {
        var box = new StackPanel { Padding = new Thickness(20, 16, 20, 2) };
        var head = new Grid { ColumnSpacing = 8 };
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); head.ColumnDefinitions.Add(new ColumnDefinition()); head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var time = Kit.Text(Clock.Hm(moment.Min), Role.Title); time.VerticalAlignment = VerticalAlignment.Center; head.Children.Add(time);
        var holiday = campus.Line?.Holidays.GetValueOrDefault(moment.Date);
        var date = Kit.Line(2, Kit.Button("前一天", () => SetMoment(moment.Date.AddDays(-1), moment.Min), Icons.Back, iconOnly: true),
            Kit.Text($"{(moment.Date == Moment.Now().Date ? "今天" : Clock.Weekdays[Clock.Weekday(moment.Date)])} {Clock.DateLabel(moment.Date)}{(holiday is not null ? $" · {holiday}" : "")}", Role.Label, "muted"),
            Kit.Button("后一天", () => SetMoment(moment.Date.AddDays(1), moment.Min), Icons.Chevron, iconOnly: true));
        foreach (var c in date.Children) ((FrameworkElement)c).VerticalAlignment = VerticalAlignment.Center;
        date.VerticalAlignment = VerticalAlignment.Center; date.Margin = new Thickness(6, 0, 0, 0);
        Grid.SetColumn(date, 1); head.Children.Add(date);
        var back = Kit.Button(isNow ? "现在" : "回到现在", () => { var n = Moment.Now(); SetMoment(n.Date, n.Min); }); back.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(back, 2); head.Children.Add(back);
        box.Children.Add(head);
        box.Children.Add(Ruler());
        return box;
    }

    private FrameworkElement Ruler()
    {
        var ruler = new Grid { Height = 40, Margin = new Thickness(0, 8, 0, 4), Background = Paint.Clear };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(ruler, "查看时间");
        double Share(int minutes) => (Math.Clamp(minutes, RulerStart, RulerEnd) - RulerStart) / (double)(RulerEnd - RulerStart);
        var lane = new Canvas { Height = 40 };
        ruler.Children.Add(lane);
        void Lay()
        {
            lane.Children.Clear();
            var w = ruler.ActualWidth; if (w <= 0) return;
            var basis = new Border { Width = w, Height = 8, CornerRadius = new CornerRadius(2), Background = Paint.Brush("surfaceSunken") }; Canvas.SetTop(basis, 9); lane.Children.Add(basis);
            foreach (var p in campus.Periods)
            {
                var a = Share(Clock.Minutes(p.Start)) * w; var b = Share(Clock.Minutes(p.End)) * w;
                var per = new Rectangle { Width = Math.Max(1, b - a), Height = 8, Fill = Paint.Brush("ink"), Opacity = .14 }; Canvas.SetLeft(per, a); Canvas.SetTop(per, 9); lane.Children.Add(per);
            }
            foreach (var hour in new[] { 8, 10, 12, 14, 16, 18, 20 })
            {
                var t = Kit.Text(hour.ToString(), Role.Caption, "faint"); t.FontSize = 10.5; t.Measure(new(100, 100));
                Canvas.SetLeft(t, Share(hour * 60) * w - t.DesiredSize.Width / 2); Canvas.SetTop(t, 22); lane.Children.Add(t);
            }
            var now = Moment.Now();
            if (moment.Date == now.Date) { var n = new Rectangle { Width = 1.5, Height = 16, Fill = Paint.Brush("now") }; Canvas.SetLeft(n, Share(now.Min) * w - .75); Canvas.SetTop(n, 5); lane.Children.Add(n); }
            var cur = new Border { Width = 3, Height = 20, CornerRadius = new CornerRadius(1.5), Background = Paint.Brush("ink") }; Canvas.SetLeft(cur, Share(moment.Min) * w - 1.5); Canvas.SetTop(cur, 3); lane.Children.Add(cur);
        }
        ruler.SizeChanged += (_, _) => Lay();
        var dragging = false;
        void From(Microsoft.UI.Xaml.Input.PointerRoutedEventArgs e)
        {
            var x = e.GetCurrentPoint(ruler).Position.X;
            var min = (int)(Math.Round((RulerStart + Math.Clamp(x / ruler.ActualWidth, 0, 1) * (RulerEnd - RulerStart)) / 5) * 5);
            moment = new Moment(moment.Date, min); isNow = false; Lay();
            ((TextBlock)((Grid)((StackPanel)sheet.Children[0]).Children[0]).Children[0]).Text = Clock.Hm(min);
        }
        ruler.PointerPressed += (_, e) => { dragging = true; ruler.CapturePointer(e.Pointer); From(e); };
        ruler.PointerMoved += (_, e) => { if (dragging) From(e); };
        ruler.PointerReleased += (_, e) => { dragging = false; ruler.ReleasePointerCapture(e.Pointer); SetMoment(moment.Date, moment.Min); };
        return ruler;
    }
}
