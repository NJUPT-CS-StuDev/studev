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
    internal static bool Enabled => Path is not null;
    internal static void Bitmap(string phase, byte[] data)
    {
        if (Path is not null) File.WriteAllBytes(Storage.PathFor($"twinview-{phase}.bmp"), data);
    }
    internal static void Note(string step, JsonObject facts)
    {
        if (Path is null) return;
        facts["step"] = step;
        facts["ms"] = Environment.TickCount64;
        try { File.AppendAllText(Path, facts.ToJsonString() + "\n"); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
