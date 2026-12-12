using System.Text.Json.Nodes;
using StuDev.Data;

namespace StuDev.Map;

/** Opt-in acceptance receipts. Normal installations never create this file or record map activity. */
internal static class MapProof
{
    private static readonly string? Path =
        Environment.GetEnvironmentVariable("STUDEV_SMOKE_MAP_TRACE") == "1"
        && !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("STUDEV_DATA_DIR"))
            ? Storage.PathFor("twinview-map-proof.ndjson") : null;
    private static readonly string? ViewportPath =
        Environment.GetEnvironmentVariable("STUDEV_SMOKE_MAP_VIEWPORT") == "1"
        && !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("STUDEV_DATA_DIR"))
            ? Storage.PathFor("map-viewport.ndjson") : null;
    internal static bool Enabled => Path is not null;
    internal static bool ViewportEnabled => ViewportPath is not null;

    internal static void Viewport(double widthDip, double heightDip, uint windowDpi)
    {
        if (ViewportPath is null) return;
        Append(ViewportPath, new JsonObject
        {
            ["widthDip"] = widthDip, ["heightDip"] = heightDip,
            ["windowDpi"] = windowDpi == 0 ? null : JsonValue.Create(windowDpi),
            ["ms"] = Environment.TickCount64,
        });
    }
    internal static void Bitmap(string phase, byte[] data)
    {
        if (Path is not null) File.WriteAllBytes(Storage.PathFor($"twinview-{phase}.bmp"), data);
    }
    internal static void Note(string step, JsonObject facts)
    {
        if (Path is null) return;
        facts["step"] = step;
        facts["ms"] = Environment.TickCount64;
        Append(Path, facts);
    }

    private static void Append(string path, JsonObject facts)
    {
        try { File.AppendAllText(path, facts.ToJsonString() + "\n"); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
