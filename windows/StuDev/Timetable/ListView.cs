// The list contains only saved tasks. Suggestions live in a separate, collapsed section.
using Microsoft.UI.Xaml;
using TextDecorations = Windows.UI.Text.TextDecorations;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;
using StuDev.World;
using Windows.Foundation;

namespace StuDev.Timetable;

/** Keep the title and trailing details on one line only when both fit at the current text scale. */
internal sealed partial class TaskLabels : Panel
{
    private bool stacked;
    private const double Gap = 4;

    protected override Size MeasureOverride(Size available)
    {
        foreach (var child in Children) child.Measure(available);
        var title = Children[0].DesiredSize;
        var details = Children[1].DesiredSize;
        var width = title.Width + 10 + details.Width;
        stacked = width > available.Width;
        return stacked ? new(Math.Max(title.Width, details.Width), title.Height + Gap + details.Height)
            : new(width, Math.Max(title.Height, details.Height));
    }

    protected override Size ArrangeOverride(Size final)
    {
        var title = Children[0].DesiredSize;
        var details = Children[1].DesiredSize;
        Children[0].Arrange(new(0, stacked ? 0 : (final.Height - title.Height) / 2, title.Width, title.Height));
        Children[1].Arrange(new(stacked ? 0 : final.Width - details.Width,
            stacked ? title.Height + Gap : (final.Height - details.Height) / 2, details.Width, details.Height));
        return final;
    }
}

public static class ListView
{
    private static readonly HashSet<string> Folded = [];
    private static bool showDone;
    private static string draft = "";
    /** Course filters derive from saved tasks only. */
    private static string? only;
    /** On a wide window, the task open beside the list, and which of its choices are open. */
    private static string? beside;
    private static string? besideOpen;

    private static (List<string> Parts, string Tone) WhenOf(PersonalTask task, Moment now)
    {
        var parts = new List<string>();
        if (task.Date is { } date) parts.Add($"{Clock.DayWord(date, now.Date)} {Clock.Hm(task.Start!.Value)}{(task.End is { } end ? $"–{Clock.Hm(end)}" : "")}");
        if (task.Due is { } due) parts.Add($"{(task.Date is not null ? "截止 " : "")}{Clock.DayWord(due.Date, now.Date)}{(due.Time is { } t ? $" {Clock.Hm(t)}" : "")}{(task.Date is null ? " 截止" : "")}");
        var group = TaskRules.Group(task, now);
        return (parts, group == "overdue" ? "danger" : group == "today" ? "brand" : "faint");
    }

    /** One task as a row: its box, its title, and what it says of itself on the right. */
    public static FrameworkElement TaskRow(CampusLine line, PersonalTask task, Moment now, Dictionary<string, string>? courses, Dictionary<string, int>? tones, Action<PersonalTask> open, bool chosen = false)
    {
        var campus = Campus.Shared;
        var row = new Grid { ColumnSpacing = 10, MinHeight = 46, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); row.ColumnDefinitions.Add(new ColumnDefinition());
        row.Children.Add(TaskMark.Create(task, () => campus.Tasks.Toggle(task)));
        var title = Kit.Text(task.Title, Role.Body, task.Done is null ? "ink" : "faint", wrap: true); if (task.Done is not null) title.TextDecorations = TextDecorations.Strikethrough;
        var meta = new WrapRow { Gap = Paint.Number("space", "s"), RowGap = 4 };
        if (task.Course is { } c && courses?.GetValueOrDefault(c) is { } name)
        {
            var tone = tones is not null && tones.TryGetValue(c, out var t) ? t : (int?)null;
            meta.Children.Add(new Border { CornerRadius = new CornerRadius(4), Padding = new Thickness(6, 1, 6, 2), Background = tone is { } a ? CampusStyle.Tone(a, "bg") : Paint.Brush("surfaceSunken"),
                Child = new TextBlock { Text = line.Short(name), TextWrapping = TextWrapping.Wrap, FontSize = 12, Foreground = tone is { } b ? CampusStyle.Tone(b, "fg") : Paint.Brush("muted") } });
        }
        var steps = campus.Tasks.Live.Where(s => s.Parent == task.Id).ToList();
        if (steps.Count > 0) meta.Children.Add(Kit.Line(3, Kit.Icon("M3,4.5 L4.2,5.7 L6.5,3.5 M3,10.5 L4.2,11.7 L6.5,9.5 M9,5 H13 M9,11 H13", 13, "faint"), Kit.Text($"{steps.Count(s => s.Done is not null)}/{steps.Count}", Role.Caption, "faint")));
        if (task.Note is not null) meta.Children.Add(Kit.Icon(Icons.Note, 13, "faint"));
        if (task.Remind?.Count > 0 || task.Due?.Remind?.Count > 0) meta.Children.Add(Kit.Icon(Icons.Bell, 13, "faint"));
        var (when, toneName) = WhenOf(task, now);
        foreach (var part in when) meta.Children.Add(Kit.Text(part, Role.Caption, toneName, wrap: true));
        var tap = new Tap(Paint.Clear, null) { Padding = new Thickness(0, 11, 4, 11),
            Content = meta.Children.Count == 0 ? title : new TaskLabels { Children = { title, meta } } };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, task.Title);
        tap.Click += (_, _) => open(task);
        Grid.SetColumn(tap, 1); row.Children.Add(tap);
        // The row open beside the list stays marked, as a selected row in a calendar's list does.
        var rest = chosen ? Paint.Faded("brand", .08) : Paint.Brush("paper");
        var outer = new Grid { Background = rest, CornerRadius = new CornerRadius(chosen ? 6 : 0) }; outer.Children.Add(row);
        outer.PointerEntered += (_, _) => outer.Background = chosen ? rest : Paint.Faded("surfaceSunken", .55);
        outer.PointerExited += (_, _) => outer.Background = rest;
        return outer;
    }

    public static FrameworkElement Make(Campus campus, CampusLine line, Moment now, Action<PersonalTask> sheet, bool wide)
    {
        var page = new StackPanel { MaxWidth = 760, HorizontalAlignment = HorizontalAlignment.Stretch };
        // Wide, a task opens beside the list and the list stays in view; narrow, it opens as a sheet over it.
        if (beside is not null && campus.Tasks.Live.All(t => t.Id != beside)) beside = null;
        void openTask(PersonalTask task) { if (!wide) { sheet(task); return; } beside = task.Id; besideOpen = null; Redraw(); }
        var courses = TaskSheet.CourseNames(line);
        var tones = CourseTones.Of(line);
        string? NameOf(PersonalTask t) => t.Course is { } c ? courses.GetValueOrDefault(c) : null;
        var allTop = campus.Tasks.Live.Where(t => t.Parent is null).ToList();
        // The courses there is something open for, in the order they first come up.
        var filters = allTop.Where(t => t.Done is null).Select(NameOf).OfType<string>().Distinct().ToList();
        var shown = filters.Count > 1 && only is not null && filters.Contains(only) ? only : null;
        var top = shown is null ? allTop : allTop.Where(t => NameOf(t) == shown).ToList();
        var open_ = top.Where(t => t.Done is null).Order(TaskRules.Order).ToList();
        var done = top.Where(t => t.Done is not null).OrderByDescending(t => t.Done, StringComparer.Ordinal).ToList();
        var identity = shown is null ? null : courses.FirstOrDefault(p => p.Value == shown).Key;
        var adder = TaskSheet.Adder(campus, line, now, _ => { }, identity, draft, value => draft = value);
        adder.Margin = new Thickness(0, 0, 0, filters.Count > 1 ? 12 : 16);
        page.Children.Add(adder);
        if (filters.Count > 1)
        {
            var choices = new List<(string Key, string Label)> { ("*", "全部") };
            choices.AddRange(filters.Select(name => (name, line.Short(name))));
            page.Children.Add(Kit.TextFilter(choices, shown ?? "*", name => { only = name == "*" ? null : name; Redraw(); }, "筛选待办课程"));
        }
        foreach (var (key, name) in Copy.TaskGroups)
        {
            var tasks = open_.Where(t => TaskRules.Group(t, now) == key).ToList();
            if (tasks.Count == 0) continue;
            var entries = new StackPanel { Visibility = Folded.Contains(key) ? Visibility.Collapsed : Visibility.Visible };
            var count = tasks.Count;
            var headRow = new Grid { ColumnSpacing = 8 };
            headRow.ColumnDefinitions.Add(new ColumnDefinition());
            headRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            headRow.Children.Add(Kit.Text(name, Role.Label, key == "overdue" ? "danger" : "muted", bold: true));
            var number = Kit.Text(count.ToString(), Role.Label, "muted");
            Grid.SetColumn(number, 1); headRow.Children.Add(number);
            page.Children.Add(Kit.Disclosure($"{name} {count}", !Folded.Contains(key), on =>
            {
                if (on) Folded.Remove(key); else Folded.Add(key);
                entries.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
            }, headRow));
            page.Children.Add(entries);
            foreach (var task in tasks) entries.Children.Add(TaskRow(line, task, now, courses, tones, openTask, wide && task.Id == beside));
        }
        if (done.Count > 0)
        {
            var completed = new StackPanel();
            void ShowCompleted(bool on)
            {
                showDone = on;
                completed.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
                if (on && completed.Children.Count == 0)
                    foreach (var task in done) completed.Children.Add(TaskRow(line, task, now, courses, tones, openTask, wide && task.Id == beside));
            }
            page.Children.Add(Kit.Disclosure($"已完成 {done.Count} 项", showDone, ShowCompleted));
            page.Children.Add(completed);
            ShowCompleted(showDone);
        }
        if (shown == null) Offers(page, campus, line, now);
        if (!wide || beside is not { } id) return page;
        var both = new Grid { ColumnSpacing = 28, HorizontalAlignment = HorizontalAlignment.Left };
        both.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); both.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(420) });
        page.Width = double.NaN; page.MinWidth = 520;
        both.Children.Add(page);
        var panel = new Border
        {
            Child = TaskSheet.Beside(campus, id, now, besideOpen, open => besideOpen = open, () => { beside = null; besideOpen = null; Redraw(); }),
            Background = Paint.Brush("paper"), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12), VerticalAlignment = VerticalAlignment.Top,
        };
        Grid.SetColumn(panel, 1); both.Children.Add(panel);
        return both;
    }

    private static void Offers(StackPanel page, Campus campus, CampusLine line, Moment now)
    {
        var offers = Suggestions.Suggest(line, now, campus.Preferences.SetAside);
        if (offers.Count == 0) return;
        var items = Kit.Column(12);
        items.Visibility = Visibility.Collapsed;
        var owner = campus.Tasks.Owner;
        foreach (var offer in offers)
        {
            var kind = offer.Key.StartsWith("lab:", StringComparison.Ordinal) ? "实验" : "考试";
            var source = $"{Clock.Parse(offer.EventDate):M月d日} {kind}";
            async void Add()
            {
                var detail = offer.Title + "\n\n" + Copy.Schedule("taskIdeaTiming");
                if (!await Kit.Confirm(page.XamlRoot, Copy.Schedule("addTaskIdea"), detail, "保存", "取消")) return;
                offer.Save(campus.Tasks, campus.Preferences, owner);
            }
            void Ignore()
            {
                if (owner != campus.Preferences.Owner) return;
                campus.Preferences.PutAside(offer.Key);
                Redraw();
            }
            items.Children.Add(Kit.Column(4, Kit.Text(offer.Title, Role.Body, wrap: true),
                Kit.Text(source, Role.Caption, "muted"),
                Kit.Picks(Kit.Button(Copy.Schedule("addTaskIdea"), Add), Kit.TextAction("忽略", Ignore))));
        }
        page.Children.Add(Kit.Hairline());
        page.Children.Add(Kit.Disclosure(Copy.Schedule("taskIdeas"), false,
            expanded => items.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed));
        page.Children.Add(items);
    }

    private static void Redraw() => Campus.Shared.Touch();
}
