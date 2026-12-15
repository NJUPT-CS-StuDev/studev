using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using StuDev.Data;
using StuDev.Timetable.Personal;
using StuDev.World;

namespace StuDev.Me;

// A single local choice covers every schedule edit for this account. The term
// selects a document inside the exchange, not another preference or request.
public sealed class Sync
{
    private readonly Campus campus;
    private readonly DispatcherQueueTimer later;
    private bool running;
    private bool again;
    private string owner = "";
    private int generation;
    private JsonNode? known;
    public sealed record Dispute(string Term, LocalPlan Local, Remote Remote);
    public JsonObject? Activity { get; private set; }
    public Dispute? Conflict { get; private set; }
    public string Status { get; private set; } = "off";
    public bool Enabled => Status != "off";
    public event Action? Changed;
    private string PathForUser => Path.Combine("sync", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(owner))) + ".bin");

    public Sync(Campus campus, DispatcherQueue queue)
    {
        this.campus = campus;
        later = queue.CreateTimer();
        later.Interval = TimeSpan.FromMilliseconds(900);
        later.IsRepeating = false;
        later.Tick += async (_, _) => await Run();
        campus.Tasks.Saved += adopted => { if (!adopted) Soon(); };
        campus.Preferences.Saved += adopted => { if (!adopted) Soon(); };
        Account.Shared.Changed += () => queue.TryEnqueue(Select);
        Select();
    }

    private void Report(string status)
    {
        Status = status;
        Changed?.Invoke();
    }

    private void Select()
    {
        var user = Account.Shared.User?.Id ?? "";
        if (owner == user) return;
        generation++;
        owner = user;
        known = null;
        Conflict = null;
        Activity = null;
        later.Stop();
        try
        {
            var saved = owner == "" ? null : Secure.Read(PathForUser);
            if (saved == null) { Report("off"); return; }
            Activity = JsonNode.Parse(saved)?["activity"]?.AsObject();
            Report("pending");
            Soon();
        }
        catch (Exception e) when (e is IOException or CryptographicException or JsonException)
        { Report("off"); }
    }

    public void Toggle(string user, bool enabled)
    {
        if (user == "" || owner != user || Account.Shared.User?.Id != user) return;
        Secure.Write(PathForUser, enabled ? "{}" : null);
        generation++;
        Conflict = null;
        later.Stop();
        Report(enabled ? "pending" : "off");
        if (enabled) _ = Run();
    }

    public void Soon()
    {
        if (!Enabled) return;
        if (running) { again = true; return; }
        later.Stop();
        later.Start();
        Report("pending");
    }

    public async Task Run(Dispute? decision = null, bool mine = true, string? remove = null, LocalPlan? before = null)
    {
        if (!Enabled || running || Account.Shared.User?.Id != owner || owner == "" ||
            campus.Selected?.Local is not { } local || campus.Term is not { } term) return;
        var user = owner;
        var epoch = generation;
        bool Current() => generation == epoch && Enabled && user == Account.Shared.User?.Id && local.Owner == user &&
            campus.Preferences.Owner == user && campus.Tasks.Owner == user && campus.Term?.Term == term.Term;
        if (!Current()) return;
        if (decision != null && (decision != Conflict || Status != "conflict")) return;
        var clear = remove != null;
        if (clear && (remove != term.Term || Status != "ok" || before != local)) return;
        later.Stop();
        running = true;
        Report("busy");
        try
        {
            var ids = clear ? [term.Term] : campus.Calendar.Select(t => t.Schedule?.Teaching)
                .OfType<string>().Append(term.Term).Distinct().ToList();
            var plans = ids.Select(id =>
            {
                var store = new PlanStore(id);
                return (Id: id, Store: store, Local: id == term.Term ? local : store.Read());
            }).ToList();
            if (!Current() || plans.Any(p => p.Local.Owner != user)) return;
            if (decision != null && !plans.Any(p => p.Id == decision.Term && PlanStore.Same(decision.Local, p.Local)))
            { again = true; return; }
            var schedules = new JsonArray();
            foreach (var plan in plans)
                schedules.Add((JsonNode)plan.Store.Edits(plan.Local, decision?.Term == plan.Id ? decision.Remote : null, mine, clear));
            var body = new JsonObject {
                ["account"] = user, ["client"] = "windows", ["known"] = known?.DeepClone(),
                ["tasks"] = JsonSerializer.SerializeToNode(campus.Tasks.All.ToList(), StorageJson.Default.ListPersonalTask),
                ["settings"] = SettingsSync.PartsOf(campus.Preferences.Snapshot()),
                ["schedules"] = schedules
            };
            var result = await Account.Shared.Request("/sync", body, foreground: false);
            if (!Current()) return;
            if (campus.Selected?.Local != local) { again = true; return; }
            var replies = plans.ToDictionary(plan => plan.Id, plan =>
                result["schedules"]?[plan.Id].Deserialize(StorageJson.Default.Remote) ?? throw new InvalidDataException());
            var changed = false;
            Dispute? mismatch = null;
            foreach (var plan in plans)
            {
                var reply = replies[plan.Id];
                if (reply.Conflicts is { Count: > 0 }) { mismatch ??= new(plan.Id, plan.Local, reply); continue; }
                var after = clear ? plan.Store.Detach(plan.Local) : plan.Store.Accept(plan.Local, reply);
                changed |= after != plan.Local;
            }
            known = result["known"];
            campus.Tasks.Adopt(result["tasks"].Deserialize(StorageJson.Default.ListPersonalTask) ?? []);
            if (SettingsSync.Taken(campus.Preferences.Snapshot(), result["settings"] as JsonObject ?? []) is { } prefs)
                campus.Preferences.Adopt(prefs);
            Conflict = mismatch;
            if (clear) Toggle(user, false);
            else
            {
                var change = result["activity"]?.AsObject();
                if (!JsonNode.DeepEquals(change, Activity))
                {
                    Secure.Write(PathForUser, new JsonObject { ["activity"] = change?.DeepClone() }.ToJsonString());
                    Activity = change;
                }
                Report(mismatch != null ? "conflict" : "ok");
            }
            if (changed) campus.ReloadPersonal();
        }
        catch (Exception error) when (error is PlatformFailure or InvalidOperationException or IOException or InvalidDataException or
            HttpRequestException or TaskCanceledException or JsonException or CryptographicException)
        {
            if (Current()) Report("error");
        }
        finally
        {
            running = false;
            if (again) { again = false; Soon(); }
        }
    }
}
