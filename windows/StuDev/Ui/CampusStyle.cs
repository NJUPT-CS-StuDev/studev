using System.Text.Json;
using Microsoft.UI.Xaml.Media;
using Windows.UI;
using static Linen.UI.Paint;

namespace StuDev.Ui;

internal static class CampusStyle
{
    private static readonly JsonElement Root = Load();

    private static JsonElement Load()
    {
        using var source = File.OpenRead(Path.Combine(AppContext.BaseDirectory, "design", "tokens.json"));
        using var document = JsonDocument.Parse(source);
        return document.RootElement.Clone();
    }

    public static JsonElement Colors => Root.GetProperty("color");
    public static int ToneCount { get; } = Root.GetProperty("course").GetProperty("light").EnumerateObject().Count();
    public static Color Scene(string name, bool night) => Parse(Root.GetProperty("scene").GetProperty(night ? "night" : "day").GetProperty(name).GetString()!);
    public static string Glyph(string name) => Root.GetProperty("glyph").GetProperty(name).GetString()!;
    public static Color ToneOf(int tone, string part, bool dark) =>
        Parse(Root.GetProperty("course").GetProperty(dark ? "dark" : "light").GetProperty($"tone{tone % ToneCount}").GetProperty(part).GetString()!);
    public static double Number(params string[] path) { var at = Root; foreach (var key in path) at = at.GetProperty(key); return at.GetDouble(); }
    public static SolidColorBrush Tone(int tone, string part) => Mix($"tone{tone % ToneCount}.{part}", dark => ToneOf(tone, part, dark));
    public static SolidColorBrush ToneFaded(int tone, string part, double keep) => Mix($"tone{tone % ToneCount}.{part}@{keep}", dark => Blend(ToneOf(tone, part, dark), Of("paper", dark), keep));
}
