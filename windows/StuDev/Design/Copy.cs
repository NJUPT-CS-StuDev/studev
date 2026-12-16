using System.Text.Json;

namespace StuDev;

internal static class Copy
{
    private static readonly JsonElement Words = Load("strings");
    internal static JsonElement Load(string name)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "design", $"{name}.json")));
        return document.RootElement.Clone();
    }

    public static string World(string key) => Words.GetProperty("world").GetProperty(key).GetString()!;
    public static string ImportRow(string key) => Words.GetProperty("importRows").GetProperty(key).GetString()!;
    public static string Planning(string key) => Words.GetProperty("planning").GetProperty(key).GetString()!;
    internal static readonly (string Key, string Name)[] ExamReminders = Labels("examReminders");
    internal static readonly (string Key, string Name)[] TaskGroups = Labels("taskGroups");
    private static (string Key, string Name)[] Labels(string key) => Words.GetProperty(key).EnumerateObject()
        .Select(entry => (entry.Name, entry.Value.GetString()!)).ToArray();
    public static string Assistant(string key) => Words.GetProperty("assistant").GetProperty(key).GetString()!;
    public static string Ordering(string key) => Words.GetProperty("ordering").GetProperty(key).GetString()!;
    public static string Layer(string key) => Words.GetProperty("layers").GetProperty(key).GetString()!;
    public static string Sync(string key) => Words.GetProperty("sync").GetProperty(key).GetString()!;
    public static string Schedule(string key) => Words.GetProperty("schedule").GetProperty(key).GetString()!;
}
