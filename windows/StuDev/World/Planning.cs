namespace StuDev.World;

public sealed record SlotRequest(string From, string To, int Minutes, int? Earliest = null, int? Latest = null, string? Exclude = null, Deadline? Due = null);
public sealed record TimeSlot(string Date, int Start, int End, List<string> Clashes, int Penalty);

/// <summary>Only attended events enter the planner. Choosing a slot remains a separate user action.</summary>
public static class Planning
{
    public static List<TimeSlot> Available(CampusLine line, SlotRequest request, Moment now, int limit = 12)
    {
        var from = Clock.Parse(request.From);
        int Offset(DateOnly day) => day.DayNumber - from.DayNumber;
        var days = Math.Min(60, Offset(Clock.Parse(request.To)) + 1);
        if (days < 1 || request.Minutes is < 1 or > 840 || limit is < 1 or > 12) return [];
        var today = Math.Clamp(Offset(now.Date), -1, days);
        var due = request.Due is null ? days : Math.Clamp(Offset(Clock.Parse(request.Due.Date)), -1, days);
        var events = new List<LineEvent>();
        for (var day = Math.Max(0, today); day < days && day <= due; day++)
            events.AddRange(line.On(from.AddDays(day)).Where(e => e.Id != request.Exclude && e.Task?.Done is null));
        int[] words = [days, request.Minutes, request.Earliest ?? 480, request.Latest ?? 1320,
            today * 1440 + now.Min, due * 1440 + (request.Due?.Time ?? 1440), limit, events.Count];
        Array.Resize(ref words, Math.Max(8 + 4 * events.Count, 1 + limit * (4 + events.Count)));
        for (var i = 0; i < events.Count; i++)
        {
            var e = events[i];
            words[8 + i * 4] = Offset(e.Date);
            words[9 + i * 4] = e.Start;
            words[10 + i * 4] = e.End;
            words[11 + i * 4] = e.Avoid switch { "must" => 2, "allow" => 0, _ => 1 };
        }
        if (Core.Slots(words, words.Length) != 1) throw new InvalidDataException("无法读取空闲时间");
        var index = 1;
        var slots = new List<TimeSlot>(words[0]);
        for (var i = 0; i < words[0]; i++)
        {
            var date = Clock.Text(from.AddDays(words[index++]));
            var start = words[index++];
            var penalty = words[index++];
            var count = words[index++];
            var clashes = new List<string>(count);
            for (var j = 0; j < count; j++) clashes.Add(events[words[index++]].Id);
            clashes.Sort(StringComparer.Ordinal);
            slots.Add(new(date, start, start + request.Minutes, clashes, penalty));
        }
        return slots;
    }
}
