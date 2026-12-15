using System.Text.Json.Serialization;
using StuDev.Data;
using StuDev.World;

namespace StuDev.Timetable.Personal;

public sealed record Seat(string Code, string Name, string Campus, string Location, string Date, string Start, string End,
    ExamConfirmation? Confirmation = null)
{
    [JsonIgnore] public ExamPlaceTime Original => new(Date, Start, End, Campus, Location);
    [JsonIgnore] public ExamPlaceTime Current => Confirmation?.Slot ?? Original;
    public static Seat? From(Exam e) => e.Course.Code is { Length: > 0 } code && e.Campus is { Length: > 0 } campus
        ? new(code, e.Course.Name, campus, e.Location, e.Date, e.Start, e.End) : null;
    public string Describe()
    {
        var slot = Current;
        return $"{Name} · {slot.Date} {slot.Start}–{slot.End} · {Exams.WrittenPlace(slot.Campus, slot.Location)}";
    }
}
public sealed record ExamConfirmation(string At, string Revision, ExamPlaceTime Slot);
public sealed record Lesson(string Name, string Campus, string Location, string Teacher, int Weekday, List<int> Periods, List<int> Weeks);
public sealed record CoursesFile(string At, List<Lesson> Rows);
public sealed record ExamPlan(string? At, List<Seat> Rows, List<Seat>? Added = null, List<string>? Skip = null)
{
    [JsonIgnore] public IEnumerable<Seat> Seats => Rows.Concat(Added ?? []);
}
public sealed record ImportChange(string Kind, int? Before, int? After, bool Hidden, bool Recheck);
public sealed record ImportDraft(Plan Next, List<ImportChange> Changes);
public sealed record End(string Date, int Period, string Name)
{
    public List<string> Affected(CampusLine line, List<TeachingMeeting> rows, string id) =>
        Teaching.Lessons(line.Term, rows, line.Holidays.Keys, bound: key => key == id ? (Date, Period) : null)
            .SelectMany(lesson => lesson.Dates.Where(day => day.Status == 3)
                .Select(day => $"{Clock.Text(day.Date!.Value)} 第 {string.Join("–", lesson.Meeting.Periods)} 节"))
            .Order(StringComparer.Ordinal).ToList();

    public static List<TeachingMeeting> Finish(TeachingTerm term, List<TeachingMeeting> rows, Dictionary<string, End>? last)
    {
        if (last is not { Count: > 0 }) return rows;
        List<TeachingMeeting> result = [];
        foreach (var lesson in Teaching.Lessons(term, rows, bound: key => last.TryGetValue(key, out var end) ? (end.Date, end.Period) : null))
        {
            var weeks = lesson.Dates.Where(day => day.Status < 3).Select(day => day.Week).ToList();
            if (weeks.Count == lesson.Dates.Count) result.Add(lesson.Meeting);
            else if (weeks.Count > 0) result.Add(lesson.Meeting with { Weeks = weeks });
        }
        return result;
    }
}

public sealed record Plan(CoursesFile? Courses = null, ExamPlan? Exams = null, Dictionary<string, End>? Last = null)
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

public sealed record Projection(List<TeachingMeeting> Meetings, int Local, List<Exam> Exams, List<string> Matched, string? Checked = null, List<string>? Covered = null, bool Unavailable = false)
{
    public static Projection Empty { get; } = new([], 0, [], []);
}
public sealed record ExamLink(string Group, string Exam, string Basis);
public sealed record Suggestion(string Name, string Campus, string Code, string Basis, int Sessions, List<Seat> Options);
public sealed record Related(List<ExamLink> Links, List<Suggestion> Suggestions);

public sealed record Selection(LocalPlan Local, Projection Rows, List<TeachingMeeting> Uncut, List<Exam> Reference)
{
    public Plan Plan => Local.Plan;
    public List<Exam> Candidates => Plan.Exams switch
    {
        null => Reference,
        { At: not null } => Rows.Exams,
        _ => [.. Rows.Exams, .. Reference.Where(e => Rows.Covered?.Contains(e.Id) != true && !Rows.Matched.Contains(e.Id))],
    };
}
