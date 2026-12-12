using System.Text.Json;
using StuDev.Map;

var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
OwnershipReplay.Run(args.SequenceEqual(["--old-slots"]), opts);
var fixture = JsonSerializer.Deserialize<Fixture>(
    File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "camera-fixture.json")), opts)!;
var legacy = args.SequenceEqual(["--legacy"]);
const string teach3 = "仙林/教3";
Require(fixture.Date == "2026-12-12" && fixture.Time == "14:00"
    && fixture.Window.SequenceEqual([600, 880]) && fixture.Camera.Zoom == 16.05, "locked reproduction input");
var checks = 1;
foreach (var frame in fixture.Frames)
{
    Require(frame.Buildings.Select(b => b.Free).SequenceEqual([33, 61, 53, 34]), "published period-6 counts");
    // Only the delayed readback booleans are injected. Their length/order/generation conforms to
    // the old native reply. A previous render hides every roof except 教2; the camera now stopped.
    var delayedDepth = new[] { false, true, false, false };
    var currentDepth = new[] { true, true, true, true };
    var beforeData = Board(frame, delayedDepth, -1, fixture.Camera, legacy);
    var at1400 = Board(frame, delayedDepth, 0, fixture.Camera, legacy);
    Console.WriteLine($"{frame.Width}x{frame.Height}, 14:00, delayed depth: {string.Join(", ", at1400.Keys)}");
    Require(at1400.ContainsKey(teach3), "教3 must be visible at 14:00");
    Require(at1400.Count == 4, "all four projected teaching anchors have space");
    Require(Same(at1400, beforeData) && Same(at1400, Board(frame, currentDepth, 0, fixture.Camera, legacy))
        && Same(at1400, Board(frame, delayedDepth, 1, fixture.Camera, legacy)), "stable through data and depth arrivals");
    checks += 4;
}
var taken = new List<LabelBox>();
var first = LabelPlacement.Find(330, 225, 60, 24, 600, 480, taken, true)!.Value;
taken.Add(first.Box);
var shifted = LabelPlacement.Find(335, 228, 60, 24, 600, 480, taken, true)!.Value;
Require(!shifted.Box.Intersects(first.Box) && Math.Abs(shifted.Top - first.Top) < 42, "nearby slots avoid overlap");
Require(LabelPlacement.Find(335, 228, 60, 24, 600, 480, taken, false) is null, "ordinary labels keep collision rule");
Require(LabelPlacement.Find(-5, 225, 60, 24, 600, 480, taken, true) is null, "offscreen pins are not shown");
Require(!LabelPlacement.KeepsAnchor(LabelPlacement.IsTeachingPin(0, true, 16.05, 52), false)
    && !LabelPlacement.KeepsAnchor(LabelPlacement.IsTeachingPin(0, false, 17.4, 52), false), "indoor / close zoom keep occlusion");
Console.WriteLine($"{checks + 4} checks passed");

static Dictionary<string, LabelBox> Board(Frame frame, bool[] depths, int day, Camera camera, bool legacy)
{
    var result = new Dictionary<string, LabelBox>();
    foreach (var (building, index) in frame.Buildings.Select((b, i) => (b, i)))
    {
        var pin = LabelPlacement.IsTeachingPin(0, false, camera.Zoom, camera.Pitch);
        if (legacy ? !depths[index] : !LabelPlacement.KeepsAnchor(pin, depths[index])) continue;
        var anchor = legacy ? building.Roof : building.Ground;
        var shownCount = day switch { 0 => building.Free, 1 => 8, _ => 0 };
        double w = 43 + 7 * (legacy ? day < 0 ? 0 : shownCount.ToString().Length : building.Rooms.ToString().Length);
        // Representative 12 DIP semi-bold card metrics. The red depth path rejects before measuring;
        // badge-size stability is tested independently of the font rasterizer.
        if (LabelPlacement.Find(anchor[0], anchor[1], w, 25, frame.Width, frame.Height,
            result.Values.ToArray(), !legacy && pin) is { } placed)
            result.Add(building.Id, placed.Box);
    }
    return result;
}
static bool Same(Dictionary<string, LabelBox> one, Dictionary<string, LabelBox> two)
    => one.Count == two.Count && one.All(kv => two.TryGetValue(kv.Key, out var box) && kv.Value == box);
static void Require(bool yes, string message)
{
    if (!yes)
    {
        Console.Error.WriteLine(message);
        Environment.Exit(1);
    }
}
record Fixture(string Date, string Time, int[] Window, Camera Camera, Frame[] Frames);
record Camera(double Zoom, double Pitch);
record Frame(double Width, double Height, Building[] Buildings);
record Building(string Id, int Rooms, int Free, double[] Roof, double[] Ground);
