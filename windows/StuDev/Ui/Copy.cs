using System.Text.Json;

namespace StuDev.Ui;

internal static class Copy
{
    private static readonly JsonElement Words = Load();
    private static JsonElement Load()
    {
        using var document = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "design", "strings.json")));
        return document.RootElement.Clone();
    }

    public static string World(string key) => Words.GetProperty("world").GetProperty(key).GetString()!;
    public static string Schedule(string key) => Words.GetProperty("schedule").GetProperty(key).GetString()!;
}
