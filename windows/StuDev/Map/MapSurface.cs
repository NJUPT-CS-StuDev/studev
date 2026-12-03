using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Input;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;

namespace StuDev.Map;

internal enum CameraUpdateMode { Jump, Ease, Fly }
internal readonly record struct ScreenPoint(double X, double Y)
{
    internal JsonArray Json() => new(X, Y);
}
internal sealed record EdgeInsets(double Top, double Right, double Bottom, double Left)
{
    internal JsonObject Json() => new() { ["top"] = Top, ["right"] = Right, ["bottom"] = Bottom, ["left"] = Left };
}
internal sealed record CameraOptions(double[]? Center = null, double? Zoom = null, double? Bearing = null, double? Pitch = null, EdgeInsets? Padding = null)
{
    internal JsonObject Json()
    {
        var result = new JsonObject();
        if (Center is { Length: >= 2 } at) result["center"] = new JsonArray(at[0], at[1]);
        if (Zoom is { } zoom) result["zoom"] = zoom;
        if (Bearing is { } bearing) result["bearing"] = bearing;
        if (Pitch is { } pitch) result["pitch"] = pitch;
        if (Padding is not null) result["padding"] = Padding.Json();
        return result;
    }
    internal static CameraOptions Read(JsonElement p) => new(
        [p.GetProperty("center")[0].GetDouble(), p.GetProperty("center")[1].GetDouble()],
        p.GetProperty("zoom").GetDouble(), p.GetProperty("bearing").GetDouble(), p.GetProperty("pitch").GetDouble(),
        p.TryGetProperty("padding", out var x) ? new EdgeInsets(x.GetProperty("top").GetDouble(), x.GetProperty("right").GetDouble(),
            x.GetProperty("bottom").GetDouble(), x.GetProperty("left").GetDouble()) : null);
}
internal readonly record struct CameraShot(double Zoom, double Bearing, double Pitch);
internal readonly record struct MapHit(string Building, string? Room);
internal readonly record struct MapAnchor(double[] At, double? Height = null, string? Building = null, bool Floor = false)
{
    internal JsonObject Json()
    {
        var result = new JsonObject { ["at"] = new JsonArray(At[0], At[1]) };
        if (Height is { } height) result["heightM"] = height;
        if (Building is not null) result["building"] = Building;
        if (Floor) result["floor"] = true;
        return result;
    }
}

/** WinUI composition host. All scene coordinates and interaction recognition come from the native renderer. */
internal sealed partial class MapSurface : SwapChainPanel
{
    private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly HashSet<uint> pointers = [];
    private TwinPanelRenderer? native;
    private bool pumping;
    private ulong lastProofFrame;
    private (string Phase, long At)? proofCapture;
    internal Task Ready => ready.Task;
    internal CameraShot? Shot { get; private set; }
    internal event Action<CameraShot>? Shown;
    internal event Action<ScreenPoint>? Tapped2;
    internal event Action<Exception>? Failed;

    public MapSurface()
    {
        Loaded += (_, _) => { ready.TrySetResult(); Start(); };
        Unloaded += (_, _) => { CancelInput(); Stop(); };
        SizeChanged += (_, _) => Resize();
        CompositionScaleChanged += (_, _) => Resize();
        PointerPressed += OnPressed;
        PointerMoved += OnMoved;
        PointerReleased += OnReleased;
        PointerCanceled += OnCanceled;
        PointerCaptureLost += OnCanceled;
        PointerWheelChanged += OnWheel;
    }

    internal void Attach(TwinAssets assets, CameraOptions camera, string iso)
    {
        Stop();
        native?.Dispose();
        native = null;
        // A valid raw pose for the ABI; the shared map camera replaces it before the first draw.
        var seed = new TwinPanelRenderer.View { X = -40, Y = -705, Z = 113, Qw = 1, Fov = 45 };
        native = TwinPanelRenderer.Attach(this, assets.Manifest, assets.Pack, seed, iso);
        if (MapProof.Enabled)
        {
            MapProof.Note("attach", new JsonObject { ["adapter"] = native.Adapter(), ["iso"] = iso });
            lastProofFrame = 0;
            ProofCapture("campus");
        }
        try
        {
            Command(new JsonObject { ["type"] = "configure", ["pose"] = camera.Json(),
                ["limits"] = new JsonObject { ["minZoom"] = 13.5, ["maxZoom"] = 21, ["minPitch"] = 0, ["maxPitch"] = 72 } });
            Start();
        }
        catch { native.Dispose(); native = null; throw; }
    }

    private void Start()
    {
        if (!pumping && native is not null && IsLoaded) { CompositionTarget.Rendering += Pump; pumping = true; }
    }
    private void Stop()
    {
        if (pumping) { CompositionTarget.Rendering -= Pump; pumping = false; }
    }
    private void Resize()
    {
        if (ActualWidth >= 1 && ActualHeight >= 1 && native is not null) Checked(() => native.Resize(this));
    }
    private void Checked(Action work)
    {
        try { work(); }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            Stop();
            MapProof.Note("presentError", new JsonObject { ["error"] = e.GetType().Name, ["detail"] = e.Message });
            Failed?.Invoke(e);
        }
    }
    private void Pump(object? sender, object e)
    {
        if (native is null || ActualWidth < 1 || ActualHeight < 1) return;
        Checked(() =>
        {
            if (!native.Present()) return;
            if (MapProof.Enabled)
            {
                var stats = native.Stats();
                if (stats.Frames == 1 || (lastProofFrame < 30 && stats.Frames >= 30))
                {
                    lastProofFrame = stats.Frames;
                    MapProof.Note("frame", new JsonObject { ["frames"] = stats.Frames, ["draws"] = stats.Draws,
                        ["chunks"] = stats.Chunks, ["triangles"] = stats.Triangles, ["width"] = ActualWidth,
                        ["height"] = ActualHeight, ["scaleX"] = CompositionScaleX, ["scaleY"] = CompositionScaleY });
                }
            }
            if (MapProof.Enabled && proofCapture is { } capture && Environment.TickCount64 >= capture.At)
            {
                proofCapture = null;
                try { MapProof.Bitmap(capture.Phase, native.Capture(this)); }
                catch (Exception error) when (error is InvalidOperationException or IOException or UnauthorizedAccessException or EntryPointNotFoundException)
                {
                    MapProof.Note("captureError", new JsonObject { ["phase"] = capture.Phase, ["detail"] = error.Message });
                }
            }
            var frame = Query("frame");
            var pose = CameraOptions.Read(frame.GetProperty("camera"));
            var camera = new CameraShot(pose.Zoom!.Value, pose.Bearing!.Value, pose.Pitch!.Value);
            Shot = camera;
            Shown?.Invoke(camera);
            foreach (var click in frame.GetProperty("clicks").EnumerateArray())
                Tapped2?.Invoke(new ScreenPoint(click.GetProperty("point")[0].GetDouble(), click.GetProperty("point")[1].GetDouble()));
        });
    }

    internal void Move(CameraOptions camera, CameraUpdateMode mode = CameraUpdateMode.Ease, double ms = 900, double? curve = null)
    {
        if (native is null) return;
        var command = new JsonObject { ["type"] = "move", ["update"] = camera.Json(), ["motion"] = mode.ToString().ToLowerInvariant(), ["durationMs"] = ms };
        if (curve is { } r) command["curve"] = r;
        Command(command);
    }
    internal CameraOptions? Fit(double[] lower, double[] upper, EdgeInsets padding, double bearing, double pitch, double? maxZoom = null)
    {
        if (native is null) return null;
        var options = new JsonObject { ["padding"] = padding.Json(), ["bearing"] = bearing, ["pitch"] = pitch };
        if (maxZoom is { } limit) options["maxZoom"] = limit;
        var value = Query("fit", new JsonObject { ["corners"] = new JsonArray(new JsonArray(lower[0], lower[1]), new JsonArray(upper[0], upper[1])), ["options"] = options });
        return value.ValueKind == JsonValueKind.Null ? null : CameraOptions.Read(value);
    }
    internal ScreenPoint?[] Project(IReadOnlyList<MapAnchor> points)
    {
        if (native is null || points.Count == 0) return new ScreenPoint?[points.Count];
        return Query("project", new JsonObject { ["points"] = Positions(points) }, points.Count * 96).EnumerateArray()
            .Select(p => p.ValueKind == JsonValueKind.Null ? (ScreenPoint?)null : new ScreenPoint(p.GetProperty("x").GetDouble(), p.GetProperty("y").GetDouble())).ToArray();
    }
    internal (uint Generation, bool[] Visible)? VisibilityForLabels()
    {
        if (native is null) return null;
        var result = Query("visibility");
        return result.ValueKind == JsonValueKind.Null ? null : (result.GetProperty("generation").GetUInt32(),
            result.GetProperty("visible").EnumerateArray().Select(x => x.GetBoolean()).ToArray());
    }
    internal void CheckVisibility(uint generation, IReadOnlyList<MapAnchor> points)
    {
        if (points.Count > 0)
            Command(new JsonObject { ["type"] = "visibility", ["generation"] = generation, ["points"] = Positions(points) });
    }
    private static JsonArray Positions(IReadOnlyList<MapAnchor> points) => new(points.Select(p => (JsonNode?)p.Json()).ToArray());
    internal MapHit? Pick(ScreenPoint p)
    {
        if (native is null) return null;
        var result = Query("pick", new JsonObject { ["point"] = p.Json() });
        return result.ValueKind == JsonValueKind.Null ? null : new MapHit(result.GetProperty("building").GetString()!, result.GetProperty("room").GetString());
    }
    internal void ProofCapture(string phase)
    {
        if (MapProof.Enabled) proofCapture = (phase, Environment.TickCount64 + 1050);
    }
    internal void SetTime(string iso)
    {
        native?.SetTime(iso);
        MapProof.Note("time", new JsonObject { ["iso"] = iso });
    }
    internal void SetGrade(bool dark) => Command(new JsonObject { ["type"] = "grade", ["dark"] = dark });
    internal void SetRoomStates(JsonArray states) => Command(new JsonObject { ["type"] = "lights", ["states"] = states });
    internal void SetPresentation(string? hidden, double flatten)
        => Command(new JsonObject { ["type"] = "presentation", ["hidden"] = hidden is null ? new JsonArray() : new JsonArray(hidden),
            ["flatten"] = flatten, ["fade"] = hidden is null ? 0 : 1 });
    internal void SetFloor(JsonObject? floor) => Command(new JsonObject { ["type"] = "floor", ["input"] = floor });
    internal void SetFloorView(double lift, double lid) => Command(new JsonObject { ["type"] = "floorView", ["lift"] = lift, ["lid"] = lid });
    internal void SetRoutes(JsonArray routes, int chosen, JsonObject style)
        => Command(new JsonObject { ["type"] = "routes", ["input"] = new JsonObject { ["routes"] = routes, ["chosen"] = chosen, ["style"] = style } });
    private JsonElement Query(string kind, JsonObject? args = null, int capacity = 16384)
    {
        args ??= new JsonObject();
        args["type"] = kind;
        return native!.Query(args, capacity);
    }
    private void Command(JsonObject command) => native?.Command(command);
    private void Input(JsonObject sample) => Checked(() => Command(new JsonObject { ["type"] = "input", ["event"] = sample }));
    private void CancelInput()
    {
        pointers.Clear();
        ReleasePointerCaptures();
        Input(new JsonObject { ["type"] = "cancel" });
    }

    private void OnPressed(object sender, PointerRoutedEventArgs e)
    {
        if (native is null || pointers.Count >= 2) return;
        var p = e.GetCurrentPoint(this);
        if (p.PointerDeviceType == PointerDeviceType.Mouse && !p.Properties.IsLeftButtonPressed && !p.Properties.IsRightButtonPressed) return;
        pointers.Add(e.Pointer.PointerId);
        CapturePointer(e.Pointer);
        Pointer(p, e, "down");
    }
    private void OnMoved(object sender, PointerRoutedEventArgs e)
    {
        if (pointers.Contains(e.Pointer.PointerId)) Pointer(e.GetCurrentPoint(this), e, "move");
    }
    private void OnReleased(object sender, PointerRoutedEventArgs e)
    {
        if (!pointers.Remove(e.Pointer.PointerId)) return;
        Pointer(e.GetCurrentPoint(this), e, "up");
        ReleasePointerCapture(e.Pointer);
    }
    private void OnCanceled(object sender, PointerRoutedEventArgs e)
    {
        if (pointers.Remove(e.Pointer.PointerId)) Pointer(e.GetCurrentPoint(this), e, "cancel");
    }
    private void Pointer(PointerPoint p, PointerRoutedEventArgs e, string phase)
    {
        var device = p.PointerDeviceType switch { PointerDeviceType.Touch => "touch", PointerDeviceType.Pen => "pen", _ => "mouse" };
        var rotate = p.Properties.IsRightButtonPressed || e.KeyModifiers.HasFlag(Windows.System.VirtualKeyModifiers.Control);
        Input(new JsonObject { ["type"] = "pointer", ["id"] = e.Pointer.PointerId, ["phase"] = phase,
            ["device"] = device, ["point"] = new JsonArray(p.Position.X, p.Position.Y), ["modifiers"] = new JsonObject { ["rotate"] = rotate } });
        e.Handled = true;
    }
    private void OnWheel(object sender, PointerRoutedEventArgs e)
    {
        if (native is null) return;
        var p = e.GetCurrentPoint(this);
        var horizontal = p.Properties.IsHorizontalMouseWheel;
        var kind = e.KeyModifiers.HasFlag(Windows.System.VirtualKeyModifiers.Control) ? "trackpadPinch" : horizontal ? "trackpadPan" : "wheel";
        // WHEEL_DELTA units are 120 per detent. The old Windows host used a quarter zoom per detent;
        // normalize that amount to the core's reference CSS-pixel conversion rather than changing the gesture.
        var wheel = p.Properties.MouseWheelDelta * (kind == "wheel" ? .25 / (120 * .002) : 1);
        Input(new JsonObject { ["type"] = "scroll", ["kind"] = kind, ["point"] = new JsonArray(p.Position.X, p.Position.Y),
            ["delta"] = horizontal ? new JsonArray(wheel, 0) : new JsonArray(0, -wheel) });
        e.Handled = true;
    }
}
