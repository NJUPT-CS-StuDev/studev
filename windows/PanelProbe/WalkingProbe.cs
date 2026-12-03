using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Map;

namespace StuDev.PanelProbe;

// An opt-in non-input desktop check: injected samples exercise the same
// normalized bridge as the panel, without claiming a physical pad was used.
internal sealed class WalkingProbe(string campus, string scenario, string receipt) : Application
{
    private readonly Stopwatch elapsed = Stopwatch.StartNew();
    private readonly List<double> heightsIn = [], heightsOut = [];
    private readonly List<int> floors = [];
    private readonly List<string> passages = [];
    private Window? window;
    private SwapChainPanel? panel;
    private TwinPanelRenderer? native;
    private DispatcherQueueTimer? timer;
    private JsonElement route;
    private double[] start = [], inputPosition = [];
    private double[] positionBefore = [];
    private string? building;
    private int targetFloor;
    private int phase, step;
    private double currentStage, firstFrame, keyMoved, padMoved, routeAt;
    private bool routeEngaged;
    private double? floorBase;
    private (long, string)? latest;
    private JsonElement? lastWalk;

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        try
        {
            using var fixture = JsonDocument.Parse(File.ReadAllBytes(scenario));
            var data = fixture.RootElement;
            start = D(data.GetProperty("initialPosition"));
            inputPosition = data.TryGetProperty("inputPosition", out var input) ? D(input) : start;
            route = data.GetProperty("route").Clone();
            building = route.GetProperty("building").GetString();
            targetFloor = data.GetProperty("committedFloors").EnumerateArray().Last().GetInt32();
            panel = new SwapChainPanel();
            window = new Window { Title = "StuDev continuous walking check", Content = panel };
            window.AppWindow.Resize(new Windows.Graphics.SizeInt32(960, 580));
            window.Closed += (_, _) => Stop();
            timer = panel.DispatcherQueue.CreateTimer();
            timer.Interval = TimeSpan.FromMilliseconds(16);
            timer.Tick += Frame;
            panel.Loaded += (_, _) => timer.Start();
            panel.SizeChanged += (_, _) => { if (native is not null) native.Resize(panel); };
            panel.CompositionScaleChanged += (_, _) => { if (native is not null) native.Resize(panel); };
            window.Activate();
        }
        catch (Exception e) { Complete(e); }
    }

    private static double[] D(JsonElement p) => p.EnumerateArray().Select(x => x.GetDouble()).ToArray();
    private static JsonArray Position(double[] p) => new(p[0], p[1]);
    private static double Delta(double[] a, double[] b) => Math.Sqrt(Math.Pow(a[0] - b[0], 2) + Math.Pow(a[1] - b[1], 2));
    private void Check(bool ok, string failure) { if (!ok) throw new InvalidDataException(failure); }
    private void Focus(bool keyboard) => Send(new() { ["type"] = "focus", ["active"] = true, ["keyboard"] = keyboard });
    private void Send(JsonObject command) => native!.Command(command);
    private void Feed(JsonObject sample) => Send(new() { ["type"] = "input", ["event"] = sample });
    private void Key(string key, bool down) => Feed(new() { ["type"] = "key", ["key"] = key, ["pressed"] = down });
    private void Pad(double right, double forward) => Feed(new() { ["type"] = "controller",
        ["moveAxis"] = new JsonArray(right, forward), ["lookAxis"] = new JsonArray(0, 0) });
    private void Scroll(bool inward) => Feed(new() { ["type"] = "scroll", ["kind"] = "wheel",
        ["point"] = new JsonArray(panel!.ActualWidth / 2, panel.ActualHeight / 2),
        ["delta"] = new JsonArray(0, inward ? -150 : 150) });
    private void Stage(int next)
    {
        phase = next;
        currentStage = elapsed.Elapsed.TotalSeconds;
        step = 0;
    }
    private void Begin()
    {
        byte[] Asset(string name) => File.ReadAllBytes(Path.Combine(campus, name));
        native = TwinPanelRenderer.Attach(panel!, Asset("twin/manifest.json"), Asset("twin/twin.pack"),
            new TwinPanelRenderer.View { Z = 150, Qw = 1, Fov = 44 }, "2026-09-21T12:00:00+08:00");
        Send(new() { ["type"] = "configure", ["pose"] = new JsonObject {
            ["center"] = Position(inputPosition), ["zoom"] = 19, ["bearing"] = 0, ["pitch"] = 0 },
            ["limits"] = new JsonObject { ["minZoom"] = 13.5, ["maxZoom"] = 21, ["minPitch"] = 0, ["maxPitch"] = 72 } });
        native.SetWalkWorld(Asset("entities.json"), Asset("model.json"), Asset("network.json"));
        Focus(true);
        Stage(0);
    }

    private void Frame(object? sender, object args)
    {
        try
        {
            if (elapsed.Elapsed.TotalSeconds > 40) throw new TimeoutException("The isolated walking check did not finish.");
            if (panel is not { ActualWidth: > 1, ActualHeight: > 1 }) return;
            if (native is null) Begin();
            if (!native!.Present()) return;
            var stats = native.Stats();
            var frame = native.Query(new() { ["type"] = "frame" }, 16384);
            var walk = frame.GetProperty("walk");
            lastWalk = walk;
            var h = walk.GetProperty("eyeOverSupportM").GetDouble();
            var weight = walk.GetProperty("firstPersonWeight").GetDouble();
            var foot = walk.GetProperty("footM");
            var support = walk.GetProperty("support");
            var outdoors = support.ValueKind == JsonValueKind.Object && support.GetProperty("kind").GetString() == "outdoors";
            var wallTime = elapsed.Elapsed.TotalSeconds - currentStage;
            latest = ((long)stats.Frames, support.ToString());
            if (stats.Frames == 1)
            {
                Check(stats.Chunks == 0 && stats.Draws > 0, "The first frame wasn't eager-only.");
                firstFrame = elapsed.Elapsed.TotalMilliseconds;
            }
            switch (phase)
            {
                case 0:
                    heightsIn.Add(h);
                    if (outdoors && weight >= .999 && Math.Abs(h - 1.6) < .01)
                    {
                        Check(heightsIn.Any(v => v is > 3 and < 13.9), "No intermediate eye height during zoom-in.");
                        positionBefore = D(foot);
                        Key("KeyW", true);
                        Stage(1);
                    }
                    else if (++step <= 28) Scroll(true);
                    else throw new InvalidDataException("A dry starting position never reached the shared eye.");
                    break;
                case 1 when wallTime > .62:
                    Key("KeyW", false);
                    keyMoved = Delta(positionBefore, D(foot));
                    Check(outdoors && keyMoved > .15, "Held W didn't move on dry ground.");
                    // Do not substitute physical XInput for this injected normalized sample.
                    Focus(false);
                    Stage(2);
                    break;
                case 2 when wallTime > .18:
                    positionBefore = D(foot);
                    Pad(1, 0);
                    Stage(3);
                    break;
                case 3 when wallTime > .64:
                    Pad(0, 0);
                    padMoved = Delta(positionBefore, D(foot));
                    Check(outdoors && padMoved > .15, "The injected controller didn't move on dry ground.");
                    Stage(4);
                    break;
                case 4:
                    heightsOut.Add(h);
                    if (weight == 0 && h >= 13.99)
                    {
                        Check(heightsOut.Any(v => v is > 3 and < 13.9), "No intermediate eye height during zoom-out.");
                        // An ordinary overview recenter, not a walking teleport.
                        Send(new() { ["type"] = "move", ["motion"] = "jump",
                            ["update"] = new JsonObject { ["center"] = Position(start), ["zoom"] = 19, ["bearing"] = 0, ["pitch"] = 0 } });
                        Stage(5);
                    }
                    else if (++step <= 28) Scroll(false);
                    else throw new InvalidDataException("The same camera did not return to overview.");
                    break;
                case 5:
                    if (outdoors && weight >= .999 && Math.Abs(h - 1.6) < .01)
                    {
                        Send(new() { ["type"] = "routes", ["followWhenNear"] = true,
                            ["input"] = new JsonObject { ["routes"] = new JsonArray(JsonNode.Parse(route.GetProperty("path").GetRawText())), ["chosen"] = 0 } });
                        routeAt = elapsed.Elapsed.TotalSeconds;
                        Stage(6);
                    }
                    else if (++step <= 30) Scroll(true);
                    else throw new InvalidDataException("The authored route start does not admit a dry optical approach.");
                    break;
                case 6:
                    var progress = walk.GetProperty("progress");
                    var state = progress.GetProperty("phase").GetString();
                    routeEngaged |= state is "walking" or "passage" or "arrived";
                    Check(!walk.GetProperty("routeHeld").GetBoolean(), "The real Wayfind path refused to start.");
                    if (state == "passage")
                    {
                        var via = progress.GetProperty("via").GetString()!;
                        if (passages.LastOrDefault() != via) passages.Add(via);
                    }
                    if (support.ValueKind == JsonValueKind.Object && support.GetProperty("kind").GetString() == "floor")
                    {
                        var on = support.GetProperty("level").GetInt32();
                        var b = support.GetProperty("building").GetString();
                        if (floors.LastOrDefault() != on) floors.Add(on);
                        if (b == building && on == targetFloor && state != "passage")
                        {
                            var baseValue = walk.GetProperty("floorBaseM");
                            floorBase = baseValue.ValueKind == JsonValueKind.Number ? baseValue.GetDouble() : null;
                            Check(routeEngaged && passages.Count > 0 && stats.Chunks > 0 && floorBase is not null,
                                "No committed canonical floor presentation from the route.");
                            Complete(null);
                        }
                    }
                    if (state == "blocked" || wallTime > 30) throw new InvalidDataException("The route did not reach the expected walkable floor.");
                    break;
            }
        }
        catch (Exception e) { Complete(e); }
    }

    private void Complete(Exception? error)
    {
        var stats = native?.Stats() ?? default;
        var record = new {
            error = error?.ToString(), adapter = native?.Adapter(), firstFrameMs = firstFrame,
            frames = stats.Frames, loadedChunks = stats.Chunks, draws = stats.Draws,
            inwardEyeM = heightsIn, outwardEyeM = heightsOut, keyWM = keyMoved,
            injectedControllerM = padMoved, hardwareController = false, routeEngaged,
            routeSeconds = routeAt == 0 ? 0 : elapsed.Elapsed.TotalSeconds - routeAt,
            destination = route.ValueKind == JsonValueKind.Object ? route.GetProperty("destination").GetString() : null,
            building, floors, floorBaseM = floorBase, passages, failureStage = phase, lastWalk,
            latestFrame = latest?.Item1, lastSupport = latest?.Item2,
        };
        File.WriteAllText(receipt, JsonSerializer.Serialize(record));
        if (error is not null) Environment.ExitCode = 1;
        Stop();
        Exit();
    }
    private void Stop()
    {
        timer?.Stop();
        native?.Dispose();
        native = null;
    }
}
