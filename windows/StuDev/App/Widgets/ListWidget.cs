// Today and all tasks share the saved list. Actual exams belong on the calendar.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Widgets;

public sealed partial class ListWidget(string id) : DeskWidget(id)
{
    private TextBox? adder;
    protected override string Kind => "list";
    protected override (string Key, string Name)[] Views => [("today", "今天"), ("all", "全部")];

    protected override FrameworkElement Under()
    {
        adder = new TextBox { PlaceholderText = Copy.Schedule("addTodo"), BorderThickness = new Thickness(0), Padding = new Thickness(6, 7, 6, 7), FontSize = 14, MinHeight = 0 };
        foreach (var key in new[] { "TextControlBackground", "TextControlBackgroundPointerOver", "TextControlBackgroundFocused", "TextControlBorderBrush", "TextControlBorderBrushPointerOver", "TextControlBorderBrushFocused" })
            adder.Resources[key] = Paint.Clear;
        AutomationProperties.SetName(adder, Copy.Schedule("addTodo"));
        adder.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { Add(); e.Handled = true; } };
        var plus = Kit.Icon("M10 4v12M4 10h12", 14, "faint", 16); plus.VerticalAlignment = VerticalAlignment.Center;
        var row = new Grid { ColumnSpacing = 4, Padding = new Thickness(10, 0, 6, 0) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); row.ColumnDefinitions.Add(new ColumnDefinition());
        row.Children.Add(plus); Grid.SetColumn(adder, 1); row.Children.Add(adder);
        return new Border { Child = row, Background = WashBrush("wash", .07), CornerRadius = new CornerRadius(8), Margin = new Thickness(12, 0, 12, 6) };
    }

    private void Add()
    {
        var campus = Campus.Shared;
        var text = adder!.Text.Trim();
        if (text.Length == 0 || campus.LiveLine is not { } line) return;
        var now = Moment.Now();
        var parsed = QuickTasks.Parse(text, now, Timetable.TaskSheet.QuickCourses(line));
        if (parsed.Title.Length == 0) return;
        var due = parsed.Due ?? (parsed.Date is null && View == "today" ? new Deadline(Clock.Text(now.Date)) : null);
        campus.Tasks.Put(new PersonalTask { Id = TaskRules.NewId(), Title = parsed.Title, Modified = "", Date = parsed.Date, Start = parsed.Start, End = parsed.End, Due = due, Priority = parsed.Priority, Course = parsed.Course, Order = -DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        adder.Text = "";
    }

    protected override void Draw(Campus campus, CampusLine line, Moment now)
    {
        var all = View == "all";
        var tasks = all ? campus.Tasks.Live.Where(t => t.Parent is null && t.Done is null).ToList() : Glance.Due(line, now);
        var shown = false;
        for (var g = 0; g < TaskRules.Groups.Length; g++)
        {
            var key = TaskRules.Groups[g];
            var group = tasks.Where(t => TaskRules.Group(t, now) == key).Order(TaskRules.Order).ToList();
            if (group.Count == 0) continue;
            Section(TaskRules.GroupNames[g]);
            foreach (var task in group) TaskRow(campus, task, now);
            shown = true;
        }
        if (!shown) Empty(all ? "暂无待办。在上方输入即可添加。" : "本周暂无待办");
    }

    private void TaskRow(Campus campus, PersonalTask task, Moment now)
    {
        var box = TaskMark.Create(task, () => campus.Tasks.Toggle(task));
        box.HorizontalAlignment = HorizontalAlignment.Left; box.Margin = new Thickness(-6, 0, 0, 0);
        TextBlock? when = null;
        if (TaskRules.When(task) is { } at)
        {
            var date = Clock.Parse(at.Date);
            var late = TaskRules.Group(task, now) == "overdue";
            // A plan is said by when it starts, a deadline by its time, a day alone by the day.
            int? minute = task.Date == at.Date && task.Start is { } start ? start : at.Time < 1440 ? at.Time : null;
            when = Words($"{Clock.DayWord(date, now.Date)}{(minute is { } m ? $" {Clock.Hm(m)}" : "")}", late ? "danger" : "brand");
        }
        var aside = task.Course is { } course && campus.LiveLine is { } line && Timetable.TaskSheet.CourseNames(line).GetValueOrDefault(course) is { } name ? line.Short(name) : null;
        Row(box, task.Title, aside, when, () => TaskDetail(campus, task, now));
    }
}
