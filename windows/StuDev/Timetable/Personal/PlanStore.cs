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
public sealed record Remote(int Revision, Plan? Plan);

public sealed class PlanStore(string term)
{
    private static readonly string[] Fields = ["courses", "exams", "last"];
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

    private LocalPlan Replace(LocalPlan before, LocalPlan next)
    {
        if (Owner != before.Owner || Encode(Read()) != Encode(before)) throw new InvalidOperationException("日程已变化，请重新核对。");
        Secure.Write(Name, next.Revision == null && next.Plan.Empty ? null : Encode(next));
        return next;
    }

    public LocalPlan Save(LocalPlan before, Plan next)
    {
        if (before.Revision == null) return Replace(before, before with { Plan = next });
        var pending = (before.Pending ?? []).ToHashSet();
        if (before.Plan.Courses != next.Courses) pending.Add("courses");
        if (before.Plan.Exams != next.Exams) pending.Add("exams");
        if (before.Plan.Last != next.Last) pending.Add("last");
        return Replace(before, before with { Plan = next, Pending = [.. pending] });
    }
    public LocalPlan Stop(LocalPlan before) => Replace(before, new(before.Plan, before.Owner));
    public LocalPlan Adopt(LocalPlan before, Remote remote) => Replace(before, new(remote.Plan ?? new(), before.Owner, remote.Revision));

    public async Task<Remote> Exchange(LocalPlan local, Remote? write = null, IEnumerable<string>? parts = null)
    {
        if (local.Owner.Length == 0 || Owner != local.Owner) throw new InvalidOperationException("请先登录当前账号。");
        var body = new JsonObject { ["account"] = local.Owner, ["term"] = term };
        if (write != null)
        {
            body["revision"] = write.Revision;
            var plan = write.Plan == null ? null : JsonSerializer.SerializeToNode(write.Plan, StorageJson.Default.Plan);
            body["changes"] = plan == null ? null : new JsonObject((parts ?? Fields)
                .Select(key => KeyValuePair.Create(key, plan[key]?.DeepClone())));
        }
        var reply = await Account.Shared.Request("/sync/schedule", body, foreground: false);
        return reply.Deserialize(StorageJson.Default.Remote) ?? throw new InvalidDataException("未能核对云端日程。");
    }

    public async Task<LocalPlan> Upload(LocalPlan local, int revision) =>
        Adopt(local, await Exchange(local, new(revision, local.Plan.Empty ? null : local.Plan)));

    public async Task Clear(LocalPlan local, int revision)
    {
        await Exchange(local, new(revision, null));
        Stop(local);
    }

    public async Task<LocalPlan> Refresh(LocalPlan local)
    {
        if (local.Revision is not { } revision) return local;
        if (local.Dirty) return Adopt(local, await Exchange(local, new(revision, local.Plan), local.Pending));
        var remote = await Exchange(local);
        return remote.Revision == revision ? local : Adopt(local, remote);
    }
}
