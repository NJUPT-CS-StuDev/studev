using System.Text.Json;
using StuDev.Data;
using StuDev.Timetable.Personal;

namespace StuDev.World;

public sealed record CalendarDocument(string Text);

public sealed record CalendarEntry(string Uid, string Summary, string Date, int? Start = null, int? End = null, string Location = "", string Description = "", List<int>? Reminders = null, bool Transparent = false, string? Last = null, string? Until = null, List<string>? Skip = null);

/** The person's selected timeline as iCalendar. A deadline marks time without reserving it. */
public static class Calendar
{
    public static readonly IReadOnlyList<string> DefaultReminders = ["eve", "hour"];

    private static List<int> Reminders(int start, IReadOnlyCollection<string> chosen)
    {
        var minutes = new int[Copy.ExamReminders.Length];
        minutes[0] = start;
        if (Core.Reminders(minutes, minutes.Length) != 1) throw new InvalidDataException("考试时间不完整");
        return minutes.Where((_, i) => chosen.Contains(Copy.ExamReminders[i].Key)).ToList();
    }

    public static List<CalendarEntry> Entries(CampusLine line, IReadOnlySet<string> kinds, IReadOnlyCollection<string>? reminders = null)
    {
        var entries = new List<CalendarEntry>();
        // A hidden view layer only affects the screen. The personal line has already applied
        // course removals, attendance and end dates. Only the export choices filter it further.
        line = line.Full;
        if (kinds.Contains("lessons"))
        {
            foreach (var lesson in Teaching.Lessons(line.Term, line.Meetings, line.Holidays.Keys, line.Periods))
            {
                if (lesson.Start < 0) continue;
                var meeting = lesson.Meeting;
                var dates = lesson.Dates.Where(day => day.Status == 1).Select(day => day.Date!.Value).Order().ToList();
                if (dates.Count == 0) continue;
                var e = line.On(dates[0]).First(e => e.Meeting?.Id == meeting.Id); var skip = new List<string>();
                for (var date = dates[0]; date < dates[^1]; date = date.AddDays(7)) if (!dates.Contains(date)) skip.Add(Clock.Text(date));
                entries.Add(new(meeting.Id, e.Name, Clock.Text(dates[0]), e.Start, e.End, e.Room is null ? "" : Names.Room(e.Room), $"第 {line.WeekOf(dates[0])}–{line.WeekOf(dates[^1])} 周" + (e.Teachers.Count > 0 ? " · " + string.Join("、", e.Teachers) : ""), [15], Until: Clock.Text(dates[^1]), Skip: skip));
            }
            foreach (var lab in line.Labs)
            {
                var e = line.On(Clock.Parse(lab.Date)).First(e => e.Lab?.Id == lab.Id);
                entries.Add(new(e.Id, "实验 · " + e.Name, lab.Date, e.Start, e.End, Names.Room(lab.Room ?? lab.Place), string.Join(" · ", new[] { lab.Project, string.Join("、", lab.Teachers) }.Where(s => !string.IsNullOrEmpty(s))), [15]));
            }
            foreach (var day in line.Holidays.Where(item => line.WeekOf(item.Key) != null).OrderBy(item => item.Key))
                entries.Add(new("off-" + Clock.Text(day.Key) + "-" + day.Value, day.Value + " · 不上课", Clock.Text(day.Key)));
        }
        if (kinds.Contains("exams")) foreach (var exam in line.Exams)
        {
            var e = line.On(Clock.Parse(exam.Date)).First(e => e.Exam?.Id == exam.Id);
            entries.Add(new(e.Id, "考试 · " + e.Name, exam.Date, e.Start, e.End, Names.Room(exam.Room ?? exam.Location), string.Join(" · ", new[] { exam.Review is null ? null : exam.Note, exam.Teacher is null ? null : "任课老师 " + exam.Teacher, exam.Students is null ? null : $"本考场 {exam.Students} 人" }.Where(s => s is not null)), Reminders(e.Start, reminders ?? DefaultReminders)));
        }
        if (kinds.Contains("run") && line.Run is { } run) foreach (var date in line.RunDays)
            entries.Add(new("run-" + date, "早锻炼", date, Clock.Minutes(run.Time[0]), Clock.Minutes(run.Time[1]), Reminders: [30]));
        if (kinds.Contains("tasks")) foreach (var task in line.Tasks.Where(t => t.Parent is null && t.Done is null && t.Deleted != true))
        {
            if (task.Date is { } date && task.Start is { } start) entries.Add(new("task-" + task.Id + "-plan", task.Title, date, start, task.End ?? Math.Min(1440, start + 30), Description: task.Note ?? "", Reminders: task.Remind));
            if (task.Due is { } due) entries.Add(new("task-" + task.Id + "-due", "截止 · " + task.Title, due.Date, due.Time, due.Time is { } time ? time + 1 : null, Description: task.Note ?? "", Reminders: due.Time is null ? due.Remind?.Select(m => -m).ToList() : due.Remind, Transparent: true));
        }
        return entries;
    }

    public static string File(string name, IEnumerable<CalendarEntry> entries, DateTimeOffset stamp)
        => Reader.Read(StorageJson.Default.CalendarDocument, writer =>
        {
            writer.WriteString("kind", "ical");
            writer.WriteString("name", name);
            writer.WriteString("stamp", stamp);
            writer.WritePropertyName("entries");
            JsonSerializer.Serialize(writer, entries, StorageJson.Default.IEnumerableCalendarEntry);
        }).Text;
}
