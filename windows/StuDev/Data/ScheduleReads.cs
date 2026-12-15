using System.Text.Json;

namespace StuDev.Data;

public enum ScheduleSource { Classes, Courses, Added, Saved, Exams, Labs, Calendar, Runs, CourseLinks, ExamLinks }

/** Only the component that could not be read is unknown. An empty response
 * from a successfully read, matching source remains a valid observation. */
public sealed class ScheduleReads
{
    private readonly HashSet<ScheduleSource> missing = [];
    public IReadOnlySet<ScheduleSource> Missing => missing;

    internal void Unavailable(ScheduleSource source) { lock (missing) missing.Add(source); }

    internal static bool Valid(List<TeachingMeeting>? rows) => rows != null && rows.TrueForAll(m =>
        m?.Id != null && m.Course?.Name != null && m.TeachingClass?.Id != null && m.Teachers != null && m.Weekday is >= 1 and <= 7
        && m.Periods is { Count: > 0 } && m.Weeks is { Count: > 0 });
    private static bool Valid(string date, string start, string end) =>
        DateOnly.TryParseExact(date, "yyyy-MM-dd", out _) && TimeOnly.TryParseExact(start, "HH:mm", out var from)
        && TimeOnly.TryParseExact(end, "HH:mm", out var until) && from < until;
    internal static bool Valid(List<Exam>? rows) => rows != null && rows.TrueForAll(e => e?.Id != null && e.Course?.Name != null
        && e.Classes != null && e.Location != null && Valid(e.Date, e.Start, e.End));
    internal static bool Valid(List<Lab>? rows) => rows != null && rows.TrueForAll(l => l?.Id != null && l.Course?.Name != null
        && l.Classes != null && l.Teachers != null && l.Periods is { Count: > 0 } && Valid(l.Date, l.Start, l.End));

    public async Task<T?> Read<T>(ScheduleSource source, Func<Task<T>> fetch) where T : class
    {
        try { return await fetch() ?? throw new InvalidDataException(); }
        catch (Exception e) when (e is IOException or InvalidDataException or JsonException or HttpRequestException or TaskCanceledException)
        {
            Unavailable(source);
            return null;
        }
    }
}
