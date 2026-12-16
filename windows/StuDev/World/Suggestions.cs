using StuDev.Data;
using StuDev.Timetable.Personal;

namespace StuDev.World;

// EventDate describes the source event. It has no bearing on when the user will work on the task.
public sealed record TaskSuggestion(string Key, string Title, string Course, string EventDate)
{
    public void Save(Tasks tasks, Me.Preferences preferences, string owner)
    {
        if (owner != tasks.Owner || owner != preferences.Owner || preferences.SetAside.Contains(Key) ||
            tasks.Live.Any(t => t.Title == Title)) return;
        tasks.Put(Accept());
        preferences.PutAside(Key);
    }

    public PersonalTask Accept() => new()
    {
        Id = TaskRules.NewId(), Title = Title, Course = Course, Modified = "",
        Order = -DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
    };
}

public static class Suggestions
{
    public static List<TaskSuggestion> Suggest(CampusLine line, Moment now, IReadOnlyCollection<string> setAside)
        => Reader.Read(StorageJson.Default.ListTaskSuggestion, writer =>
        {
            void Event(string kind, string id, string date, string start, ExamCourse course, string name)
            {
                writer.WriteStartObject();
                writer.WriteString("kind", kind);
                writer.WriteString("id", id);
                writer.WriteString("date", date);
                writer.WriteString("start", start);
                writer.WriteString("course", CourseIdentity.Linked(course.Code, course.Name, line.Meetings));
                writer.WriteString("name", name);
                writer.WriteEndObject();
            }
            writer.WriteString("kind", "suggestions");
            writer.WriteString("today", Clock.Text(now.Date));
            writer.WriteStartArray("events");
            foreach (var exam in line.Exams) Event("exam", exam.Id, exam.Date, exam.Start, exam.Course, line.Short(exam.Course.Name));
            foreach (var lab in line.Labs) Event("lab", lab.Id, lab.Date, lab.Start, lab.Course, lab.Project);
            writer.WriteEndArray();
            writer.WriteStartArray("titles");
            foreach (var task in line.Tasks.Where(t => t.Deleted != true)) writer.WriteStringValue(task.Title);
            writer.WriteEndArray();
            writer.WriteStartArray("setAside");
            foreach (var key in setAside) writer.WriteStringValue(key);
            writer.WriteEndArray();
        });
}
