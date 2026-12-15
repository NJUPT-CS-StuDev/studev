using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

internal static class CustomCourseSheet
{
    public static void Open(CustomCourse? course = null)
    {
        var campus = Campus.Shared;
        if (campus.Term is not { } term) return;
        var body = new StackPanel { Padding = new Thickness(20, 18, 20, 22), Spacing = 8 };
        body.Children.Add(Pages.SheetHead(Pages.SheetTitle(course is null ? "添加自定义课程" : "编辑课程"), () => App.Window?.Close()));
        var name = Kit.Field(course?.Name ?? "", "课程名称", "课程名称"); body.Children.Add(name);
        body.Children.Add(Pages.Section("每周几上课"));
        var days = new WrapRow(); var checks = new Dictionary<int, CheckBox>();
        for (var day = 1; day <= 7; day++) { var check = new CheckBox { Content = Clock.Weekdays[day], IsChecked = course?.Days.Contains(day) ?? day == 1 }; checks[day] = check; days.Children.Add(check); }
        body.Children.Add(days);
        var from = course?.Periods[0] ?? 1; var to = course?.Periods[^1] ?? Math.Min(2, campus.Periods.Count);
        var options = campus.Periods.Select(p => (p.Period.ToString(), $"第 {p.Period} 节 · {p.Start}–{p.End}")).ToList();
        body.Children.Add(Kit.Row("开始节次", Pages.ChoiceField("开始节次", options, from.ToString(), value => from = int.Parse(value))));
        body.Children.Add(Kit.Row("结束节次", Pages.ChoiceField("结束节次", options, to.ToString(), value => to = int.Parse(value))));
        var weeks = Kit.Field(course is null ? $"1-{term.Weeks.Count}" : string.Join(',', course.Weeks), "如 1-16、单1-15 或 3,5,7", "教学周");
        body.Children.Add(Pages.Section("教学周")); body.Children.Add(weeks);
        var room = Kit.Field(course?.Room ?? "", "地点（可不填）", "地点"); body.Children.Add(room);
        var teacher = Kit.Field(course?.Teacher ?? "", "教师（可不填）", "教师"); body.Children.Add(teacher);
        var error = Kit.Text("", Role.Caption, "danger", wrap: true); body.Children.Add(error);
        var saveCourse = Kit.Action(course is null ? "添加课程" : "保存修改", () =>
        {
            var picked = checks.Where(c => c.Value.IsChecked == true).Select(c => c.Key).ToList();
            var parsed = Courses.Weeks(weeks.Text, term.Weeks.Count);
            if (name.Text.Trim().Length == 0 || picked.Count == 0 || parsed is null || from > to) { error.Text = "请填写课程名称，选择星期，并检查周次和节次。"; return; }
            string? Optional(string text, int limit = 60) => text.Trim().Length == 0 ? null : text.Trim()[..Math.Min(limit, text.Trim().Length)];
            Choices.SaveCustom(campus.Preferences, term.Term, new(course?.Id ?? Guid.NewGuid().ToString(), name.Text.Trim()[..Math.Min(60, name.Text.Trim().Length)], picked, [from, to], parsed, Optional(room.Text), Optional(teacher.Text, 40)));
            App.Window?.Close();
        }, go: true);
        var footer = Kit.Line(16, Kit.TextAction("取消", () => App.Window?.Close(), colour: "muted"), saveCourse); footer.HorizontalAlignment = HorizontalAlignment.Right; footer.Margin = new Thickness(0, 12, 0, 0); body.Children.Add(footer);
        App.Window?.Sheet(body, 560);
    }
}
