using System.Runtime.CompilerServices;
using StuDev.Data;

namespace StuDev.World;

internal sealed record LessonDate(int Week, DateOnly? Date, int Status);
internal sealed record ScheduledLesson(TeachingMeeting Meeting, int Start, int End, List<LessonDate> Dates);

internal static class Teaching
{
    private static readonly DateOnly Epoch = new(1970, 1, 1);
    private static readonly ConditionalWeakTable<TeachingTerm, int[]> Days = new();
    private static int Day(string text) => Clock.Parse(text).DayNumber - Epoch.DayNumber;

    private static void Calendar(List<int> data, TeachingTerm term)
    {
        data.Add(term.Weeks.Count);
        foreach (var w in term.Weeks) data.AddRange([w.Week, Day(w.Start), Day(w.End)]);
    }

    public static int? Week(TeachingTerm term, DateOnly date)
    {
        if (term.Weeks.Count == 0) return null;
        var days = Days.GetValue(term, t =>
        {
            var first = Day(t.Weeks[0].Start);
            var size = Day(t.Weeks[^1].End) - first + 1;
            if (size is < 1 or > 366) throw new InvalidDataException("学期日期超出范围。");
            List<int> input = [first];
            Calendar(input, t);
            var table = new int[input.Count + size];
            input.CopyTo(table);
            if (Core.Calendar(table, table.Length) != 1) throw new InvalidDataException("校历数据不完整。");
            return table;
        });
        var offset = date.DayNumber - Epoch.DayNumber - days[0];
        var start = 2 + 3 * term.Weeks.Count;
        return offset >= 0 && start + offset < days.Length && days[start + offset] > 0 ? days[start + offset] : null;
    }

    public static IEnumerable<ScheduledLesson> Lessons(TeachingTerm term, List<TeachingMeeting> meetings,
        ICollection<DateOnly>? holidays = null, List<TeachingPeriod>? periods = null, Func<string, (string Date, int Period)?>? bound = null)
    {
        List<int> data = [];
        Calendar(data, term);
        data.Add(holidays?.Count ?? 0);
        if (holidays != null) foreach (var day in holidays) data.Add(day.DayNumber - Epoch.DayNumber);
        data.Add(periods?.Count ?? 0);
        if (periods != null) foreach (var p in periods) data.AddRange([p.Period, Clock.Minutes(p.Start), Clock.Minutes(p.End)]);
        int pos = data.Count;
        foreach (var row in meetings)
        {
            var end = bound?.Invoke(row.TeachingClass.Id);
            data.AddRange([row.Weekday, row.Periods[0], row.Periods[^1], end is { } e ? Day(e.Date) : int.MaxValue, end?.Period ?? 0, row.Weeks.Count]);
            foreach (var week in row.Weeks) data.AddRange([week, 0]);
        }
        int[] words = [.. data];
        if (Core.Lessons(words, words.Length) != 1) throw new InvalidDataException("课表日期不完整。");
        foreach (var row in meetings)
        {
            int from = words[pos + 1], to = words[pos + 2];
            pos += 6;
            List<LessonDate> dates = [];
            foreach (var week in row.Weeks)
            {
                int day = words[pos++], status = words[pos++];
                dates.Add(new(week, status == 0 ? null : Epoch.AddDays(day), status));
            }
            yield return new(row, from, to, dates);
        }
    }
}
