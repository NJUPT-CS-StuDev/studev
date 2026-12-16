// One's own settings on this device, in the same shape the web keeps them (web/campus/world/preferences.ts), so that
// they sync alike: the class one is in, the campus one is usually on.
using System.Text.Json;
using System.Text.Json.Nodes;

namespace StuDev.Me;

public sealed class Preferences
{
    public string Owner { get; private set; } = "";
    private string File => Data.Storage.AccountFile("preferences.json", Owner);
    private JsonObject value = [];
    private Preferences() { }
    public static Preferences Load()
    {
        var preferences = new Preferences();
        preferences.Select(Account.Shared.User?.Id ?? "");
        return preferences;
    }
    public void Select(string owner)
    {
        Owner = owner;
        value = [];
        try { value = (JsonNode.Parse(System.IO.File.ReadAllText(File)) as JsonObject) ?? []; }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
        if (value["run"] is JsonObject plan && plan["days"] is JsonArray days)
        {
            var term = (string?)plan["term"];
            if (term is null && DateOnly.TryParseExact((string?)days.FirstOrDefault(), "yyyy-MM-dd", out var first))
            {
                var year = first.Year - (first.Month < 8 ? 1 : 0);
                term = $"{year}-{year + 1}-{(first.Month is >= 2 and < 8 ? 2 : 1)}";
            }
            plan.Remove("term");
            if (term != null) value["run"] = new JsonObject { [term] = plan.DeepClone() };
            else value.Remove("run");
            Data.Storage.Write(File, value.ToJsonString(Data.Storage.Json));
        }
    }
    public string? Class => value["class"]?.GetValue<string>();
    public string Campus => value["campus"]?.GetValue<string>() ?? StuDev.Product.Campus;
    /** Which parts changed, here or as taken from another device. */
    public event Action<IReadOnlySet<string>>? Changed;
    public event Action<bool>? Saved;
    public T? Get<T>(string section, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> shape) => value[section] is { } node ? node.Deserialize(shape) : default;
    public JsonObject Snapshot() => (JsonObject)value.DeepClone();
    /** One part as it is kept, a copy: absent when it was never set. */
    public JsonNode? Part(string section) => value[section]?.DeepClone();
    public void Set<T>(string section, T next, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> shape) => Change(section, JsonSerializer.SerializeToNode(next, shape));
    public void Change(string section, JsonNode? next)
    {
        if (JsonNode.DeepEquals(value[section], next)) return;
        var changed = (JsonObject)value.DeepClone();
        if (next is null) changed.Remove(section); else changed[section] = next.DeepClone();
        if (SettingsSync.Sections.Contains(section))
        {
            var modified = changed["modified"] as JsonObject ?? [];
            modified[section] = Stamp();
            changed["modified"] = modified;
        }
        Save(changed);
    }
    public static string Stamp() => DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ");
    public void SetClass(string klass)
    {
        Change("class", JsonValue.Create(klass));
    }
    // Accepted and dismissed suggestions share the source event key, independent of editorial titles.
    public IReadOnlyList<string> SetAside => value["hints"]?["setAside"]?.AsArray().Select(k => (string)k!).ToList() ?? [];
    public void PutAside(string key)
    {
        var hints = Part("hints") as JsonObject ?? [];
        hints["setAside"] = new JsonArray([.. SetAside.Where(k => k != key).Append(key).TakeLast(200).Select(k => (JsonNode)k)]);
        Change("hints", hints);
    }
    public void Adopt(JsonObject next)
    {
        if (JsonNode.DeepEquals(value, next)) return;
        Save((JsonObject)next.DeepClone(), true);
    }
    private void Save(JsonObject next, bool adopt = false)
    {
        Data.Storage.Write(File, next.ToJsonString(Data.Storage.Json));
        var changed = next.Select(p => p.Key).Union(value.Select(p => p.Key)).Where(key => key != "modified" && !JsonNode.DeepEquals(value[key], next[key])).ToHashSet();
        value = next;
        Changed?.Invoke(changed);
        Saved?.Invoke(adopt);
    }
}

/** How settings travel between devices, as settingsOf, mergeSettings and settingsTaken on the web: part by part, the later change wins. */
public static class SettingsSync
{
    public static readonly string[] Sections = ["class", "campus", "timetable", "examAttendance", "examReminders", "labs", "layers", "hiddenLayers", "events", "run", "hints"];
    /** The parts the campus line is drawn from: a change to one of them draws the line again. */
    public static readonly string[] Line = ["class", "campus", "timetable", "examAttendance", "examReminders", "labs", "layers", "hiddenLayers", "events", "run"];
    private const string Never = "1970-01-01T00:00:00.000Z";

    /** Every part present, with when it last changed; a part kept from before changes were stamped counts as changed never. */
    public static JsonObject PartsOf(JsonObject settings)
    {
        var parts = new JsonObject(); var modified = settings["modified"] as JsonObject;
        foreach (var section in Sections)
        {
            var at = (string?)modified?[section];
            if (settings[section] is null && at is null) continue;
            parts[section] = new JsonObject { ["value"] = settings[section]?.DeepClone(), ["modified"] = at ?? Never };
        }
        return parts;
    }

    /** Two sides' parts merged: each part from whichever side changed it later. */
    public static JsonObject Merge(JsonObject mine, JsonObject theirs)
    {
        var merged = new JsonObject();
        foreach (var section in Sections)
        {
            var left = mine[section] as JsonObject; var right = theirs[section] as JsonObject;
            var kept = left is null ? right : right is null ? left : string.CompareOrdinal((string)right["modified"]!, (string)left["modified"]!) > 0 ? right : left;
            if (kept is not null) merged[section] = kept.DeepClone();
        }
        return merged;
    }

    /** The settings with the parts that changed later elsewhere taken in, or null when none did. */
    public static JsonObject? Taken(JsonObject settings, JsonObject merged)
    {
        JsonObject? next = null;
        var modified = settings["modified"] as JsonObject ?? [];
        foreach (var section in Sections)
        {
            if (merged[section] is not JsonObject part || part["modified"] is not JsonValue stamp || !stamp.TryGetValue<string>(out var at)) continue;
            var mine = (string?)modified[section] ?? "";
            if (string.CompareOrdinal(at, mine) < 0) continue;
            if (at == mine && JsonNode.DeepEquals(part["value"], settings[section])) continue;
            next ??= (JsonObject)settings.DeepClone();
            if (part["value"] is null) next.Remove(section); else next[section] = part["value"]!.DeepClone();
            var stamps = next["modified"] as JsonObject ?? []; stamps[section] = at; next["modified"] = stamps;
        }
        return next;
    }
}
