using StuDev.World;

namespace StuDev;

/** Windows checks twice per minute. A missed earlier alert expires at the next one. */
internal sealed record Reminder(string Id, string Title, string? Room, DateTime At, DateTime Until)
{
    internal bool Due(DateTime now) => At <= now && now < Until;

    internal static IEnumerable<Reminder> ForTasks(Tasks tasks)
    {
        foreach (var task in tasks.Live.Where(t => t.Parent is null && t.Done is null))
        {
            if (task.Date is { } date && task.Start is { } start && task.Remind is { Count: > 0 } plan)
                foreach (var reminder in Series(task, "plan", date, start, plan)) yield return reminder;
            if (task.Due is { Remind: { Count: > 0 } alarms } due)
                foreach (var reminder in Series(task, "due", due.Date, due.Time ?? 1440, alarms)) yield return reminder;
        }
    }

    private static IEnumerable<Reminder> Series(PersonalTask task, string anchor, string date, int minute, List<int> offsets)
    {
        var target = Clock.Parse(date).ToDateTime(TimeOnly.MinValue).AddMinutes(minute);
        var until = target;
        // All-day offsets are minutes after midnight. Timed offsets count back from the target.
        var alarms = minute == 1440 ? offsets.Distinct().OrderDescending() : offsets.Distinct().Order();
        foreach (var offset in alarms)
        {
            if (TaskRules.ReminderAt(task, offset, anchor) is not { } time) continue;
            var at = time.Date.ToDateTime(TimeOnly.MinValue).AddMinutes(time.Min);
            var label = anchor == "due" ? "截止提醒" : offset == 0 ? "待办开始" : "执行提醒";
            var id = $"task:{task.Id}:{anchor}:{date}:{minute}:{offset}";
            yield return new(id, $"{label} · {task.Title}", null, at, at == target ? target.AddMinutes(1) : until);
            until = at;
        }
    }
}
