using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.World;

namespace StuDev.Ai;

internal static class ScheduleTools
{
    private static readonly Dictionary<string, string> Kinds = new() { ["class"] = "课", ["lab"] = "实验", ["exam"] = "考试", ["run"] = "早锻炼", ["task"] = "待办" };
    internal static string Day(DateOnly day) => $"{Clock.DateLabel(day)} {Clock.Weekdays[Clock.Weekday(day)]}";

    internal static JsonObject Event(LineEvent e)
    {
        var item = new JsonObject
        {
            ["kind"] = Kinds[e.Kind], ["name"] = e.Name, ["time"] = $"{Clock.Hm(e.Start)}–{Clock.Hm(e.End)}",
            ["room"] = e.Room, ["avoid"] = Copy.Planning(e.Avoid)
        };
        if (e.Task is { } task)
        {
            item["task"] = task.Id;
            item["done"] = task.Done != null;
        }
        return item;
    }

    internal static JsonObject Exam(Exam exam, Moment now)
    {
        var date = Clock.Parse(exam.Date);
        return new JsonObject
        {
            ["course"] = exam.Course.Name, ["date"] = exam.Date, ["day"] = Day(date),
            ["time"] = $"{exam.Start}–{exam.End}", ["room"] = exam.Location,
            ["ended"] = date < now.Date || (date == now.Date && Clock.Minutes(exam.End) <= now.Min)
        };
    }
}
