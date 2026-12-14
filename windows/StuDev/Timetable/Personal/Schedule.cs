using System.Text.Json.Serialization;
using StuDev.Data;
using StuDev.World;

namespace StuDev.Timetable.Personal;

public sealed record Seat(string Code, string Name, string Campus, string Location, string Date, string Start, string End)
{
    public static Seat? From(Exam e) => e.Course.Code is { Length: > 0 } code && e.Campus is { Length: > 0 } campus
        ? new(code, e.Course.Name, campus, e.Location, e.Date, e.Start, e.End) : null;
    public string Describe() => $"{Name} · {Date} {Start}–{End} · {Campus} {Location}";
}
public sealed record Lesson(string Name, string Campus, string Location, string Teacher, int Weekday, List<int> Periods, List<int> Weeks);
public sealed record CoursesFile(string At, List<Lesson> Rows);
public sealed record ExamsFile(string At, List<Seat> Rows, List<Seat>? Added = null, List<string>? Skip = null);
public sealed record End(string Date, int Period, string Name)
{
    private bool Later(DateOnly date, TeachingMeeting meeting) =>
        string.CompareOrdinal(Clock.Text(date), Date) > 0 || Clock.Text(date) == Date && meeting.Periods[^1] > Period;

    private static DateOnly? On(TeachingTerm term, TeachingMeeting row, int week) =>
        term.Weeks.Find(w => w.Week == week) is { } w ? Clock.Parse(w.Start).AddDays(row.Weekday - 1) : null;

    public List<string> Affected(CampusLine line, List<TeachingMeeting> rows, string id) =>
        (from m in rows where m.TeachingClass.Id == id
         from week in m.Weeks
         let date = On(line.Term, m, week)
         where date.HasValue && !line.Holidays.ContainsKey(date.Value) && Later(date.Value, m)
         select $"{Clock.Text(date.Value)} 第 {string.Join("–", m.Periods)} 节").Order(StringComparer.Ordinal).ToList();

    public static List<TeachingMeeting> Finish(TeachingTerm term, List<TeachingMeeting> rows, Dictionary<string, End>? last)
    {
        if (last is not { Count: > 0 }) return rows;
        List<TeachingMeeting> result = [];
        foreach (var meeting in rows)
        {
            if (!last.TryGetValue(meeting.TeachingClass.Id, out var end)) { result.Add(meeting); continue; }
            var weeks = meeting.Weeks.Where(w => On(term, meeting, w) is not { } date || !end.Later(date, meeting)).ToList();
            if (weeks.Count > 0) result.Add(meeting with { Weeks = weeks });
        }
        return result;
    }
}

public sealed record Plan(CoursesFile? Courses = null, ExamsFile? Exams = null, Dictionary<string, End>? Last = null)
{
    [JsonIgnore] public bool Imported => Courses != null || Exams != null;
    [JsonIgnore] public bool Empty => !Imported && Last is not { Count: > 0 };

    public Plan Attending(IEnumerable<string> ids, bool attend)
    {
        if (Exams is null) return this;
        var skip = (Exams.Skip ?? []).ToHashSet();
        if (attend) skip.ExceptWith(ids); else skip.UnionWith(ids);
        return this with { Exams = Exams with { Skip = [.. skip] } };
    }

    public Plan Until(string id, End? end)
    {
        var last = new Dictionary<string, End>(Last ?? []);
        if (end == null) last.Remove(id); else last[id] = end;
        return this with { Last = last.Count == 0 ? null : last };
    }
}

public sealed record Review(string Id, string Reason, List<string> Options);
public sealed record Projection(List<TeachingMeeting> Meetings, int Local, List<Exam> Exams, List<string> Matched, List<Review> Reviews)
{
    public static Projection Empty { get; } = new([], 0, [], [], []);
}
public sealed record Selection(LocalPlan Local, Projection Rows, List<TeachingMeeting> Uncut, List<Exam> Reference)
{
    public Plan Plan => Local.Plan;
}
