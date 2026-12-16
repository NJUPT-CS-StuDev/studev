using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using StuDev.Data;
using StuDev.Me;

namespace StuDev.Timetable.Personal;

public sealed record LocalPlan(Plan Plan, string Owner, int? Revision = null, List<string>? Pending = null)
{
    [JsonIgnore] public bool Dirty => Pending is { Count: > 0 };
}
public sealed record Remote(int Revision, Plan? Plan, List<string>? Conflicts = null);

public sealed class PlanStore(string term)
{
    private static readonly string[] Fields = ["courses", "exams", "labs", "last"];
    private static string Owner => Account.Shared.User?.Id ?? "";
    private string Name => Path.Combine("personal", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{Owner}:{term}"))) + ".bin");
    private static string Encode(LocalPlan local) => JsonSerializer.Serialize(local, StorageJson.Default.LocalPlan);

    public LocalPlan Read()
    {
        try
        {
            if (Secure.Read(Name) is not { } value) return new(new(), Owner);
            if (JsonSerializer.Deserialize(value, StorageJson.Default.LocalPlan) is { } local && local.Owner == Owner) return local;
        }
        catch (CryptographicException) { }
        catch (JsonException) { }
        throw new InvalidDataException("本机日程无法读取，请检查当前 Windows 账户。");
    }

    internal static bool Same(LocalPlan a, LocalPlan b) => Encode(a) == Encode(b);

    private LocalPlan Replace(LocalPlan before, LocalPlan next)
    {
        if (Owner != before.Owner || !Same(Read(), before)) throw new InvalidOperationException("日程已变化，请重新核对。");
        Secure.Write(Name, next.Revision == null && next.Plan.Empty ? null : Encode(next));
        return next;
    }

    public LocalPlan Save(LocalPlan before, Plan next)
    {
        if (before.Revision == null) return Replace(before, before with { Plan = next });
        var pending = (before.Pending ?? []).ToHashSet();
        if (before.Plan.Courses != next.Courses) pending.Add("courses");
        if (before.Plan.Exams != next.Exams) pending.Add("exams");
        if (before.Plan.Labs != next.Labs) pending.Add("labs");
        if (before.Plan.Last != next.Last) pending.Add("last");
        return Replace(before, before with { Plan = next, Pending = [.. pending] });
    }
    public LocalPlan Accept(LocalPlan before, Remote remote)
    {
        if (remote.Conflicts is { Count: > 0 }) throw new InvalidOperationException("请先核对有改动的日程。");
        if (!before.Dirty && remote.Revision == before.Revision) return before;
        return Replace(before, new(remote.Plan ?? new(), before.Owner, remote.Revision));
    }

    public LocalPlan Detach(LocalPlan before) => Replace(before, new(before.Plan, before.Owner));

    public JsonObject Edits(LocalPlan local, Remote? reviewed = null, bool mine = true, bool clear = false)
    {
        var body = new JsonObject { ["term"] = term };
        var pending = local.Pending ?? [];
        if (!clear && local.Revision != null && pending.Count == 0) return body;
        var plan = JsonSerializer.SerializeToNode(local.Plan, StorageJson.Default.Plan)!.AsObject();
        var edits = new JsonObject();
        foreach (var key in Fields)
        {
            if (local.Revision == null ? !plan.ContainsKey(key) : !pending.Contains(key)) continue;
            if (!mine && reviewed?.Conflicts?.Contains(key) == true) continue;
            edits[key] = plan[key]?.DeepClone();
        }
        if (clear || edits.Count > 0)
        {
            body["revision"] = reviewed?.Revision ?? local.Revision ?? 0;
            body["changes"] = clear ? null : edits;
        }
        return body;
    }
}
