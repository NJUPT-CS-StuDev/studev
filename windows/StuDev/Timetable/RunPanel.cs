using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using StuDev.Data;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

internal static class RunPanel
{
    private static Grid Pair(FrameworkElement left, FrameworkElement right, bool equal = false)
    {
        var pair = new Grid { ColumnSpacing = 10 };
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        pair.ColumnDefinitions.Add(new ColumnDefinition { Width = equal ? new GridLength(1, GridUnitType.Star) : GridLength.Auto });
        right.VerticalAlignment = VerticalAlignment.Center;
        pair.Children.Add(left);
        Grid.SetColumn(right, 1);
        pair.Children.Add(right);
        return pair;
    }

    public static FrameworkElement Progress(Mornings runs, MorningRun rule, int adjust)
    {
        var tally = runs.Tally;
        var parts = runs.Segments;
        var left = parts[2] + tally.Need;
        var heading = Pair(Kit.Text(left > 0 ? $"还要跑 {left} 次" : "已达目标", Role.Heading), Kit.Text($"目标 {rule.Required} 次", Role.Label, "muted"));
        Brush[] colors = [Paint.Brush("free"), Paint.Brush("exam"), Paint.Faded("brand", .52), Paint.Faded("muted", .24)];
        var names = new[] { $"已跑 {tally.Done}", adjust < 0 ? $"扣减 {-adjust}" : $"奖励 {adjust}", $"已排 {tally.Planned}", $"待排 {tally.Need}" };
        var bar = new Grid { Height = 11, ColumnSpacing = 2, CornerRadius = new CornerRadius(6) };
        var labels = new WrapRow { Gap = 14 };
        for (int i = 0; i < parts.Length; i++)
        {
            if (parts[i] > 0)
            {
                var stroke = new Border { Background = colors[i] };
                Grid.SetColumn(stroke, bar.ColumnDefinitions.Count);
                bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(parts[i], GridUnitType.Star) });
                bar.Children.Add(stroke);
            }
            var dot = new Border { Background = colors[i], CornerRadius = new CornerRadius(3), Height = 9, Width = 9, VerticalAlignment = VerticalAlignment.Center };
            labels.Children.Add(Kit.Line(5, dot, Kit.Text(names[i], Role.Label, "muted")));
        }
        return Kit.Column(12, heading, bar, labels);
    }

    public static FrameworkElement Editor(Campus campus, CampusLine line, MorningRun rule, Mornings runs, Moment now)
    {
        var tally = runs.Tally;
        var body = Kit.Column(14, Progress(runs, rule, line.RunAdjust));
        var dates = Kit.Text($"{Clock.DateLabel(Clock.Parse(rule.Start))} – {Clock.DateLabel(Clock.Parse(rule.End))} · {string.Join("–", rule.Time)}", Role.Label, "muted", wrap: true);
        dates.VerticalAlignment = VerticalAlignment.Center;
        body.Children.Add(campus.RunLink is { Length: > 0 } link ? Pair(dates, Kit.TextAction("学校通知 ↗", () => ExamHistory.Browse(link))) : dates);
        var proposal = runs.Proposal;
        var shortage = new Mornings(line, rule, now, days: proposal).Tally.Need;
        var auto = Kit.Action(tally.Planned > 0 ? "重新安排" : "自动安排",
            () => RunSettings.Update(campus.Preferences, line.Term.Term, rule, s => s with { Days = proposal }), go: true);
        auto.IsEnabled = tally.Planned > 0 || tally.Need > shortage;
        var edit = Kit.Action("调整计划", () => Edit(campus, line, rule));
        edit.HorizontalAlignment = auto.HorizontalAlignment = HorizontalAlignment.Stretch;
        body.Children.Add(Pair(edit, auto, true));
        if (shortage > 0) body.Children.Add(Kit.Text(tally.Planned == 0 && shortage == tally.Need ? "这段时间已没有可排的日期" : $"排满还差 {shortage} 次", Role.Label, "muted"));
        body.Margin = new Thickness(0, 6, 0, 20);
        return body;
    }

    private static void Edit(Campus campus, CampusLine line, MorningRun rule)
    {
        var body = Personal.PersonalSheet.Card("早锻炼计划");
        var (min, max) = Mornings.Bounds(line.Term, campus.Calendar);
        static DateTimeOffset Date(string text) => new(Clock.Parse(text).ToDateTime(TimeOnly.MinValue));
        CalendarDatePicker Picker(string label, string value) => new()
        {
            Header = label, MinDate = Date(min), MaxDate = Date(max), Date = Date(value),
            HorizontalAlignment = HorizontalAlignment.Stretch, FirstDayOfWeek = Windows.Globalization.DayOfWeek.Monday,
            DateFormat = "{year.full}年{month.integer}月{day.integer}日"
        };
        static TextBox Field(string label, string value)
        {
            var box = Kit.Field(value, value, label); box.Header = label; return box;
        }
        var start = Picker("开始日期", rule.Start);
        var end = Picker("结束日期", rule.End);
        var from = Field("开始时间", rule.Time[0]);
        var to = Field("结束时间", rule.Time[1]);
        var goal = Field("目标次数", rule.Required.ToString());
        var adjust = Field("奖励与扣减", line.RunAdjust.ToString());
        body.Children.Add(Pair(start, end, true));
        body.Children.Add(Pair(from, to, true));
        body.Children.Add(Pair(goal, adjust, true));
        body.Children.Add(Kit.Text("已排日期过了结束时间就计入已跑，点日期可取消。", Role.Caption, "muted", wrap: true));
        var error = Kit.Text("", Role.Label, "danger");
        body.Children.Add(error);
        var save = Kit.Action("保存", () => {
            if (start.Date is not { } a || end.Date is not { } b || a.Date > b.Date) { error.Text = "请选择有效的起止日期"; return; }
            if (!TimeOnly.TryParseExact(from.Text.Trim().Replace('：', ':'), "HH:mm", out var t1) ||
                !TimeOnly.TryParseExact(to.Text.Trim().Replace('：', ':'), "HH:mm", out var t2) || t1 >= t2)
                { error.Text = "请输入有效时段，例如 06:35 – 07:20"; return; }
            if (!int.TryParse(goal.Text, out var target) || target is < 1 or > 366) { error.Text = "目标次数应在 1 到 366 之间"; return; }
            if (!int.TryParse(adjust.Text, out var credit) || credit is < -200 or > 200) { error.Text = "奖励与扣减应在 −200 到 200 之间"; return; }
            var window = new RunWindow(Clock.Text(DateOnly.FromDateTime(a.Date)), Clock.Text(DateOnly.FromDateTime(b.Date)), target,
                [Clock.Hm(t1.Hour * 60 + t1.Minute), Clock.Hm(t2.Hour * 60 + t2.Minute)]);
            RunSettings.Update(campus.Preferences, line.Term.Term, rule, s => s with { Window = window, Adjust = credit });
            App.Window?.Close();
        }, go: true);
        if (campus.Notice is { } notice)
            body.Children.Add(Pair(Kit.TextAction("采用学校安排", () => {
                start.Date = Date(notice.Start); end.Date = Date(notice.End);
                from.Text = notice.Time[0]; to.Text = notice.Time[1]; goal.Text = notice.Required.ToString(); error.Text = "";
            }), save));
        else body.Children.Add(save);
        App.Window?.Sheet(body, 480);
    }
}
