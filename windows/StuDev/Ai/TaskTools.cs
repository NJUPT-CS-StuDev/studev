using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.World;

namespace StuDev.Ai;

/** A task drafted, to be confirmed; `Call` is the tool call that drafted it, so it shows in that answer. */
public sealed record TaskProposal(World.PersonalTask Task, string? Id, string? Expected, string Key, string Call, bool Saved = false);

/** Neither reading nor drafting a task requires a timetable. Only a confirmed draft can reach Tasks.Put. */
internal static class TaskTools
{
    internal static string ActionLabel(IReadOnlyList<TaskProposal> open, IReadOnlySet<string> selected)
    {
        if (selected.Count == 0) return "请选择待办";
        var save = open.Any(d => d.Id != null && selected.Contains(d.Key));
        var key = selected.Count == open.Count
            ? (save ? "draftSaveAll" : "draftAddAll")
            : (save ? "draftSaveSome" : "draftAddSome");
        return Copy.Assistant(key).Replace("{count}", selected.Count.ToString());
    }

    internal static IEnumerable<string> Changes(TaskProposal proposal, Tasks tasks)
    {
        if (proposal.Saved) yield break;
        var before = proposal.Id is null ? null : tasks.Live.FirstOrDefault(t => t.Id == proposal.Id);
        if (proposal.Id != null && (before == null || before.Modified != proposal.Expected))
        {
            yield return "原待办已变动，请重新起草。";
            yield break;
        }
        if (before?.Date != null && proposal.Task.Date == null) yield return Copy.Assistant("draftClearPlan");
        if (before?.Due != null && proposal.Task.Due == null) yield return Copy.Assistant("draftClearDue");
        if ((before?.Done != null) != (proposal.Task.Done != null))
            yield return Copy.Assistant(proposal.Task.Done == null ? "draftReopen" : "draftDone");
        if (before?.Note != proposal.Task.Note)
            yield return proposal.Task.Note is { } note ? Copy.Assistant("draftNote").Replace("{note}", note) : Copy.Assistant("draftClearNote");
    }

    internal static bool Confirm(Tasks tasks, TaskProposal proposal)
    {
        if (proposal.Saved) return false;
        if (proposal.Id is { } id && !tasks.Live.Any(t => t.Id == id && t.Modified == proposal.Expected)) return false;
        tasks.Put(proposal.Task with
        {
            Id = proposal.Id ?? TaskRules.NewId(),
            Done = proposal.Task.Done == "awaiting-confirmation" ? Me.Preferences.Stamp() : proposal.Task.Done
        });
        return true;
    }

    internal static JsonNode? List(Tasks tasks) =>
        JsonSerializer.SerializeToNode(tasks.Live.ToList(), StorageJson.Default.ListPersonalTask);

    internal static JsonObject Propose(Tasks tasks, JsonObject args, string call, Action<TaskProposal> propose)
    {
        var proposal = Proposal(args, tasks, call);
        propose(proposal);
        var task = JsonSerializer.SerializeToNode(proposal.Task, StorageJson.Default.PersonalTask)!.AsObject();
        task.Remove("id");
        task.Remove("modified");
        return new JsonObject { ["state"] = "awaiting_user_confirmation", ["proposal"] = proposal.Key, ["task"] = task };
    }

    private static TaskProposal Proposal(JsonObject args, Tasks tasks, string call)
    {
        var id = (string?)args["id"]; var old = id is null ? null : tasks.Live.FirstOrDefault(t => t.Id == id);
        if (id is not null && old is null) throw new ArgumentException("要修改的待办不存在。");
        var title = ((string)args["title"]!).Trim(); title = title[..Math.Min(200, title.Length)];
        var task = (old ?? new PersonalTask { Id = "proposal", Title = "", Modified = "proposal" }) with { Title = title };
        int? Int(string key) => (int?)args[key];
        task = args.ContainsKey("date") ? task with { Date = Clock.Text(Assistant.ToolDate((string)args["date"]!)), Start = Int("start"), End = Int("end") } : task with { Start = Int("start") ?? task.Start, End = Int("end") ?? task.End };
        if (args.ContainsKey("due_date")) task = task with { Due = (task.Due ?? new Deadline("")) with { Date = Clock.Text(Assistant.ToolDate((string)args["due_date"]!)), Time = Int("due_time") ?? task.Due?.Time } };
        else if (args.ContainsKey("due_time")) { if (task.Due is null) throw new ArgumentException("请先给出截止日期。"); task = task with { Due = task.Due with { Time = Int("due_time") } }; }
        if (args.ContainsKey("note")) { var note = ((string)args["note"]!).Trim(); task = task with { Note = note.Length > 0 ? note[..Math.Min(4000, note.Length)] : null }; }
        if (args.ContainsKey("done")) task = task with { Done = (bool)args["done"]! ? "awaiting-confirmation" : null };
        if (task.Title.Length == 0 || (task.Date is null) != (task.Start is null) || task.End is not null && (task.Start is null || task.End <= task.Start)) throw new ArgumentException("执行安排需要有效日期、开始和结束；截止请单独指定。");
        return new(task, old?.Id, old?.Modified, Guid.NewGuid().ToString(), call);
    }
}
