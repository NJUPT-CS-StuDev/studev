// One's own task. A new one starts as one line typed as one says it — 明天下午3点 交毛概作业 #毛概 !! — read back as it
// is typed; then the task's own sheet: its title edited where it stands, and in one row when it is planned, when it
// is due, how important it is and which course it is for, each opening its few choices in place; then its steps and
// a note. Everything is kept as it is changed. TaskSheet.tsx and ListView.tsx, natively.
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Documents;
using TextDecorations = Windows.UI.Text.TextDecorations;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

public static class TaskSheet
{
    private static readonly (int Value, string Name)[] Priorities = [(0, "无"), (1, "低"), (2, "中"), (3, "高")];
    private static readonly int[] Durations = [15, 30, 60, 90, 120];

    public static List<QuickCourse> QuickCourses(CampusLine line) => line.Meetings
        .GroupBy(m => CourseIdentity.Key(m.Course.Code, m.Course.Name))
        .Select(g => new QuickCourse(g.Key, [Names.Course(g.First().Course.Name), line.Short(g.First().Course.Name)])).ToList();
    public static Dictionary<string, string> CourseNames(CampusLine line) => line.Meetings
        .GroupBy(m => CourseIdentity.Key(m.Course.Code, m.Course.Name))
        .ToDictionary(g => g.Key, g => line.CourseNames?.GetValueOrDefault(g.Key) ?? Names.Course(g.First().Course.Name));

    /** What one typed line was read as, said back before it is added. */
    private static List<string> ReadBack(CampusLine line, QuickTask quick, Moment now, Dictionary<string, string> courses)
    {
        var said = new List<string>();
        if (quick.Date is { } date) said.Add($"{Clock.DayWord(date, now.Date)} {Clock.Hm(quick.Start!.Value)}{(quick.End is { } end ? $"–{Clock.Hm(end)}" : "")}");
        if (quick.Due is { } due) said.Add($"{Clock.DayWord(due.Date, now.Date)}{(due.Time is { } t ? $" {Clock.Hm(t)}" : "")} 截止");
        if (quick.Priority is int p and > 0) said.Add(new[] { "", "低优先级", "中优先级", "高优先级" }[p]);
        if (quick.Course is { } course) said.Add(line.Short(courses.GetValueOrDefault(course) ?? course));
        return said;
    }

    /** Show the parsed schedule while typing. Enter alone confirms it. */
    public static FrameworkElement Adder(Campus campus, CampusLine line, Moment now, Action<PersonalTask> added, string? course = null,
        string draft = "", Action<string>? draftChanged = null)
    {
        var courses = CourseNames(line); var quick = QuickCourses(line);
        var column = new StackPanel { Spacing = 8 };
        var box = Kit.Field(draft, Copy.Schedule("todoHint"), Copy.Schedule("addTodo"));
        var row = new Grid { ColumnSpacing = 8 };
        row.ColumnDefinitions.Add(new ColumnDefinition()); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(box);
        var add = Kit.Action("添加", () => { }, go: true); add.Visibility = Visibility.Collapsed; Grid.SetColumn(add, 1); row.Children.Add(add);
        column.Children.Add(row);
        var read = new WrapRow { Gap = 6 };
        column.Children.Add(read);
        void Add()
        {
            if (box.Text.Trim().Length == 0) return;
            var parsed = QuickTasks.Parse(box.Text, now, quick);
            if (parsed.Title.Length == 0) return;
            // A task just added goes first in its group, where it is seen.
            var task = new PersonalTask { Id = TaskRules.NewId(), Title = parsed.Title, Modified = "", Date = parsed.Date, Start = parsed.Start, End = parsed.End, Due = parsed.Due, Priority = parsed.Priority, Course = parsed.Course ?? course, Order = -DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
            // Put redraws the page before WinUI necessarily delivers TextChanged.
            draftChanged?.Invoke("");
            box.Text = "";
            campus.Tasks.Put(task);
            added(campus.Tasks.All.First(t => t.Id == task.Id));
        }
        add.Click += (_, _) => Add();
        void Read()
        {
            read.Children.Clear();
            var text = box.Text.Trim();
            add.Visibility = text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            read.Visibility = add.Visibility;
            if (text.Length == 0) return;
            var parsed = QuickTasks.Parse(text, now, quick);
            var said = ReadBack(line, parsed, now, courses);
            if (said.Count == 0) { read.Children.Add(Kit.Text($"未指定日期，将放入「{Copy.TaskGroups.Single(g => g.Key == "someday").Name}」", Role.Caption, "faint")); return; }
            foreach (var item in said) read.Children.Add(new Border
            {
                Child = Kit.Text(item, Role.Caption, "brand", wrap: true),
                Background = Paint.Faded("brand", .1),
                CornerRadius = new CornerRadius(6), Padding = new Thickness(8, 3, 8, 4)
            });
            var title = Kit.Text(parsed.Title, Role.Label, bold: true); title.VerticalAlignment = VerticalAlignment.Center; title.Margin = new Thickness(2, 0, 0, 0);
            read.Children.Add(title);
        }
        box.TextChanged += (_, _) => { draftChanged?.Invoke(box.Text); Read(); };
        box.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { Add(); e.Handled = true; } };
        Read();
        return column;
    }

    /** A new task: one line, then its own sheet. */
    public static void New(Campus campus, Moment now)
    {
        if (campus.Line is not { } line) return;
        var column = new StackPanel { Spacing = 14 };

        var adder = Adder(campus, line, now, task => Open(campus, task.Id, now));
        adder.Margin = new Thickness(0, 0, 4, 0);
        column.Children.Add(adder);
        var hint = Kit.Text("输入日期和时间可安排待办。用“前”标明截止时间，用 # 关联课程，用 ! 设置优先级。", Role.Caption, "faint", wrap: true); hint.Margin = new Thickness(0, 0, 4, 0);
        column.Children.Add(hint);
        App.Window?.Sheet(Copy.Schedule("newTodo"), column, 520);
    }

    /** Where a task is shown: a sheet over the page, or the panel beside the list. */
    private sealed record Host(Action<FrameworkElement> Show, Action Close, Action<string?> Keep, bool Beside = false);

    public static void Open(Campus campus, string id, Moment now)
    {
        var host = new Host(element => App.Window?.RefreshSheet(element), () => App.Window?.Close(), _ => { });
        App.Window?.Sheet("待办详情", Make(campus, id, now, null, host), 480);
    }

    /**
     * The same task, in place beside the list on a wide window, as a calendar opens one: `close` takes it away. The
     * page is drawn again whenever a task changes, so the choices left open are kept by the list (`open`, `keep`).
     */
    public static FrameworkElement Beside(Campus campus, string id, Moment now, string? open, Action<string?> keep, Action close)
    {
        var holder = new Border();
        var host = new Host(element => holder.Child = element, close, keep, true);
        holder.Child = Make(campus, id, now, open, host);
        return holder;
    }

    private static FrameworkElement Make(Campus campus, string id, Moment now, string? panel, Host host)
    {
        var line = campus.Line!;
        var task = campus.Tasks.All.First(t => t.Id == id);
        void Redraw(string? open = null) { host.Keep(open); host.Show(Make(campus, id, now, open, host)); }
        void Save(PersonalTask next, string? open) { host.Keep(open); campus.Tasks.Put(next); Redraw(open); }
        var courses = CourseNames(line);

        var root = new StackPanel();
        var planned = task.Date is { } date ? line.On(Clock.Parse(date)).FirstOrDefault(e => e.Task?.Id == task.Id) : null;
        var dayLayout = planned is null ? null : Events.Details(line, planned, true);
        if (planned is not null && Events.Switcher(line, planned, dayLayout!, other => {
            if (other.Task is { } next) Open(campus, next.Id, now);
            else Events.Open(campus, other, now);
        }) is { } strip) root.Children.Add(strip);
        var titleRow = new Grid { ColumnSpacing = 10 };
        titleRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); titleRow.ColumnDefinitions.Add(new ColumnDefinition());
        titleRow.Children.Add(TaskMark.Create(task, () => { campus.Tasks.Toggle(task); Redraw(panel); }));
        var title = new TextBox { Text = task.Title, FontSize = 20, FontWeight = FontWeights.SemiBold, BorderThickness = new Thickness(0), Background = Paint.Clear, Padding = new Thickness(0, 2, 0, 2), TextWrapping = TextWrapping.Wrap };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(title, Copy.Schedule("todo"));
        title.Resources["TextControlBackgroundFocused"] = Paint.Clear; title.Resources["TextControlBackgroundPointerOver"] = Paint.Clear; title.Resources["TextControlBorderBrushFocused"] = Paint.Clear;
        void Rename()
        {
            var text = title.Text.Trim();
            if (text.Length == 0) { title.Text = task.Title; return; }
            if (text == task.Title || campus.Tasks.Live.FirstOrDefault(t => t.Id == id) is not { } current) return;
            task = current with { Title = text };
            campus.Tasks.Put(task);
        }
        title.LostFocus += (_, _) => Rename();
        title.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { Rename(); e.Handled = true; } };
        Grid.SetColumn(title, 1); titleRow.Children.Add(title);
        var head = new Border { Padding = host.Beside ? new Thickness(16, 16, 16, 14) : new Thickness(8, 0, 0, 8), BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1), Child = host.Beside ? Pages.SheetHead(titleRow, host.Close) : titleRow };
        var edge = new Grid(); edge.Children.Add(head); edge.Children.Add(new Border { Width = 3, Background = Paint.Brush("brand"), HorizontalAlignment = HorizontalAlignment.Left });
        root.Children.Add(edge);
        var body = new StackPanel { Padding = host.Beside ? new Thickness(20, 14, 20, 20) : new Thickness(0, 14, 0, 0) };
        root.Children.Add(body);

        // Scheduling and priority expand here. The course list can also be searched by full name.
        var late = task.Due is { } d0 && task.Done is null && (string.CompareOrdinal(d0.Date, Clock.Text(now.Date)) < 0 || d0.Date == Clock.Text(now.Date) && (d0.Time ?? 1440) <= now.Min);
        var plan = task.Date is { } pd ? $"{Clock.DayWord(pd, now.Date)} {Clock.Hm(task.Start!.Value)}{(task.End is { } pe ? $"–{Clock.Hm(pe)}" : "")}" : "安排时间";
        var due = task.Due is { } dd ? $"{Clock.DayWord(dd.Date, now.Date)}{(dd.Time is { } dt ? $" {Clock.Hm(dt)}" : "")} 截止" : "截止";
        var course = task.Course is { } c ? courses.GetValueOrDefault(c) : null;
        var chips = new WrapRow { Gap = 8, Margin = new Thickness(0, 0, 0, 12) };
        void Chip(string key, string text, bool set, string? colour = null)
        {
            var open = panel == key;
            var tap = Kit.Pick(text, open, () => Redraw(open ? null : key));
            if (!open && set) tap.BorderBrush = colour is null ? Paint.Faded("ink", .3) : Paint.Brush(colour);
            chips.Children.Add(tap);
        }
        Chip("plan", plan, task.Date is not null);
        Chip("due", due, task.Due is not null, late ? "danger" : null);
        Chip("priority", task.Priority is > 0 ? $"{Priorities[task.Priority.Value].Name}优先级" : "优先级", task.Priority is > 0, task.Priority switch { 1 => null, 2 => "warning", 3 => "danger", _ => null });
        if (courses.Count > 0 || task.Course is not null)
        {
            Option ForCourse(KeyValuePair<string, string> course)
            {
                var label = line.Short(course.Value);
                return new Option(course.Key, label, label == course.Value ? null : course.Value);
            }
            chips.Children.Add(Kit.TextPicker("关联课程", [new("*", "不关联课程"), .. courses.Select(ForCourse)],
                course is null ? null : task.Course, key => Save(task with { Course = key == "*" ? null : key }, null),
                search: ("搜索课程", "没有匹配的课程"), placeholder: "课程"));
        }
        body.Children.Add(chips);

        var quickDays = QuickDays(now.Date);
        // A custom date can be outside the shortcuts, and a new task has no date.
        // The calendar owns the value. Shortcuts set it without inventing a default.
        WrapRow DateActions(string? value, Action<string> pick, Tap? first = null)
        {
            var row = new WrapRow { Gap = Paint.Number("space", "m"), RowGap = 0 };
            if (first != null) row.Children.Add(first);
            foreach (var (name, date) in quickDays)
                row.Children.Add(Kit.TextAction(name, () => pick(date), colour: value == date ? "brand" : "muted"));
            return row;
        }
        var duration = task.Start is { } s0 && task.End is { } e0 ? e0 - s0 : 30;
        StackPanel Panel() { var p = new StackPanel { Spacing = 8, Padding = new Thickness(12), Margin = new Thickness(0, 0, 0, 12), CornerRadius = new CornerRadius(12), Background = Paint.Brush("surfaceSunken") }; body.Children.Add(p); return p; }
        TextBlock Label(string text) { var t = Kit.Text(text, Role.Caption, "muted"); t.FontSize = 12.5; t.Margin = new Thickness(0, 4, 0, 0); return t; }
        List<int> Toggle(List<int>? list, int minutes) => list?.Contains(minutes) == true ? list.Where(v => v != minutes).ToList() : (list ?? []).Append(minutes).Order().ToList();

        if (panel == "plan")
        {
            var p = Panel();
            void PlanOn(string date) { var start = task.Start ?? 9 * 60; Save(task with { Date = date, Start = start, End = task.End ?? Math.Min(1440, start + duration) }, "plan"); }
            p.Children.Add(DateActions(task.Date, PlanOn));
            p.Children.Add(DatePick(task.Date, PlanOn));
            if (task.Date is not null)
            {
                var times = new Grid { ColumnSpacing = 10 };
                times.ColumnDefinitions.Add(new ColumnDefinition()); times.ColumnDefinitions.Add(new ColumnDefinition());
                var start = TimeField(task.Start!.Value, "开始", minutes => Save(task with { Start = minutes!.Value, End = Math.Min(1440, minutes.Value + duration) }, "plan"));
                times.Children.Add(Kit.Column(4, Label("开始"), start));
                var options = Durations.Append(duration).Distinct().Order()
                    .Select(minutes => (minutes.ToString(), minutes < 60 ? $"{minutes} 分钟" : $"{minutes / 60.0:0.#} 小时"));
                var lengths = Pages.Picker("用时", options, duration.ToString(), value =>
                    Save(task with { End = Math.Min(1440, task.Start!.Value + int.Parse(value)) }, "plan"));
                var right = Kit.Column(4, Label("用时"), lengths); Grid.SetColumn(right, 1); times.Children.Add(right);
                p.Children.Add(times);
                p.Children.Add(Label("提醒"));
                p.Children.Add(Kit.Picks([.. TaskRules.TimedReminders.Select(r => (UIElement)Kit.Pick(r.Name, task.Remind?.Contains(r.Minutes) == true, () => Save(task with { Remind = Toggle(task.Remind, r.Minutes) }, "plan")))]));
            }
            var slots = new StackPanel();
            var actions = new List<UIElement> { Kit.TextAction("找一段空闲", () =>
            {
                slots.Children.Clear();
                var found = Planning.Available(line, new SlotRequest(Clock.Text(now.Date), Clock.Text(now.Date.AddDays(6)), duration, Exclude: task.Id, Due: task.Due), now, 6);
                if (found.Count == 0) slots.Children.Add(Pages.Empty(task.Due is null ? "接下来 7 天内没有合适的时段" : "截止前没有合适的时段"));
                foreach (var slot in found)
                    slots.Children.Add(Kit.ListRow($"{Clock.DayWord(slot.Date, now.Date)} {Clock.Hm(slot.Start)}–{Clock.Hm(slot.End)}",
                        slot.Clashes.Count > 0 ? $"与 {slot.Clashes.Count} 项「尽量避开」的安排重叠" : "没有需要避开的安排",
                        open: () => Save(task with { Date = slot.Date, Start = slot.Start, End = slot.End }, null)));
            }) };
            if (task.Date is not null) actions.Add(Kit.TextAction("不安排时间", () => Save(task with { Date = null, Start = null, End = null, Remind = null }, "plan")));
            p.Children.Add(Kit.Picks([.. actions]));
            p.Children.Add(slots);
        }
        if (panel == "due")
        {
            var p = Panel();
            void DueOn(string date) => Save(task with { Due = task.Due is null ? new(date) : task.Due with { Date = date } }, "due");
            // A task for a course is most often due at its next class: one tap sets the deadline to when that class begins.
            var nextClass = task.Course is { } taskCourse ? line.NextLesson(taskCourse, now) : null;
            var atClass = nextClass is not null && task.Due?.Date == Clock.Text(nextClass.Date) && task.Due.Time == nextClass.Start;
            Tap? beforeClass = null;
            if (nextClass is not null)
            {
                beforeClass = Kit.TextAction("下节课前", () => Save(task with { Due = new(Clock.Text(nextClass.Date), nextClass.Start) }, "due"),
                    colour: atClass ? "brand" : "muted");
                ToolTipService.SetToolTip(beforeClass, $"{Clock.DayWord(Clock.Text(nextClass.Date), now.Date)} {Clock.Hm(nextClass.Start)} 上课");
            }
            p.Children.Add(DateActions(atClass ? null : task.Due?.Date, DueOn, beforeClass));
            p.Children.Add(DatePick(task.Due?.Date, DueOn));
            if (task.Due is { } dueSet)
            {
                var time = TimeField(dueSet.Time, "时间", minutes => Save(task with { Due = dueSet with { Time = minutes, Remind = null } }, "due"), true);
                time.Width = 120;
                var small = Kit.Text("留空则在当天结束时截止", Role.Caption, "faint", wrap: true);
                p.Children.Add(Kit.Picks(Label("时间"), time, small));
                p.Children.Add(Label("提醒"));
                var options = dueSet.Time is not null ? TaskRules.TimedReminders : TaskRules.DayReminders;
                p.Children.Add(Kit.Picks([.. options.Select(r => (UIElement)Kit.Pick(r.Name, dueSet.Remind?.Contains(r.Minutes) == true, () => Save(task with { Due = dueSet with { Remind = Toggle(dueSet.Remind, r.Minutes) } }, "due")))]));
                p.Children.Add(Kit.TextAction("不设截止时间", () => Save(task with { Due = null }, "due")));
            }
        }
        if (panel == "priority")
            Panel().Children.Add(Kit.Choice(Priorities.Select(pr => (pr.Value.ToString(), pr.Name)).ToList(),
                (task.Priority ?? 0).ToString(), key => Save(task with { Priority = key == "0" ? null : int.Parse(key) }, null), "优先级"));

        // Its steps, each with its box; a new one typed at the end.
        foreach (var step in campus.Tasks.Live.Where(t => t.Parent == id))
        {
            var row = new Grid { ColumnSpacing = 10, MinHeight = 40, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); row.ColumnDefinitions.Add(new ColumnDefinition()); row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var item = step;
            row.Children.Add(TaskMark.Create(item, () => { campus.Tasks.Toggle(item); Redraw(panel); }));
            var words = Kit.Text(step.Title, Role.Body, step.Done is null ? "ink" : "faint", wrap: true); words.VerticalAlignment = VerticalAlignment.Center; if (step.Done is not null) words.TextDecorations = TextDecorations.Strikethrough;
            Grid.SetColumn(words, 1); row.Children.Add(words);
            var drop = new Tap(Paint.Clear, Paint.Brush("surfaceSunken")) { Content = Kit.Icon(Icons.Cross, 12, "faint"), Width = 26, Height = 26, CornerRadius = new CornerRadius(6) };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(drop, "删除步骤");
            drop.Click += (_, _) => { campus.Tasks.Delete(item.Id); Redraw(panel); };
            Grid.SetColumn(drop, 2); row.Children.Add(drop);
            body.Children.Add(row);
        }
        var next = Bare("+ 添加步骤", "添加步骤");
        next.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter && next.Text.Trim().Length > 0) { campus.Tasks.Put(new PersonalTask { Id = TaskRules.NewId(), Title = next.Text.Trim(), Parent = id, Modified = "" }); Redraw(panel); } };
        body.Children.Add(next);
        if (planned is not null) body.Children.Add(EventChoices.Make(campus, line, planned, dayLayout!));
        var note = Bare("备注", "备注"); note.Text = task.Note ?? ""; note.AcceptsReturn = true; note.TextWrapping = TextWrapping.Wrap; note.MinHeight = 72;
        note.LostFocus += (_, _) =>
        {
            var text = note.Text.Trim();
            if (text == (task.Note ?? "") || campus.Tasks.Live.FirstOrDefault(t => t.Id == id) is not { } current) return;
            task = current with { Note = text.Length > 0 ? text : null };
            campus.Tasks.Put(task);
        };
        body.Children.Add(new Border { BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 1, 0, 0), Child = note, Margin = new Thickness(0, 4, 0, 12) });

        var buttons = new Grid { ColumnSpacing = 8 };
        buttons.ColumnDefinitions.Add(new ColumnDefinition()); buttons.ColumnDefinitions.Add(new ColumnDefinition());
        var delete = Kit.Action("删除", async () =>
        {
            if (!await Kit.Confirm(root.XamlRoot, "删除待办？", $"「{task.Title}」和它的子项将一起删除。", "删除", "取消", destructive: true)) return;
            if (!root.IsLoaded || !campus.Tasks.Live.Any(t => t.Id == id)) return;
            campus.Tasks.Delete(id);
            host.Close();
        }, colour: "danger"); delete.HorizontalAlignment = HorizontalAlignment.Stretch;
        var done = Kit.Action(task.Done is not null ? "标为未完成" : "完成", () => { campus.Tasks.Toggle(task); if (task.Done is null) host.Close(); else Redraw(panel); }, go: true); done.HorizontalAlignment = HorizontalAlignment.Stretch;
        Grid.SetColumn(done, 1);
        buttons.Children.Add(delete); buttons.Children.Add(done);
        body.Children.Add(buttons);
        return root;
    }

    /** A text box with no box: a line one writes on (.tadd-step, .tnote). */
    private static TextBox Bare(string placeholder, string label)
    {
        var box = new TextBox { PlaceholderText = placeholder, FontSize = 14.5, BorderThickness = new Thickness(0), Background = Paint.Clear, Padding = new Thickness(0, 10, 0, 10), MinHeight = 40 };
        box.Resources["TextControlBackgroundFocused"] = Paint.Clear; box.Resources["TextControlBackgroundPointerOver"] = Paint.Clear; box.Resources["TextControlBorderBrushFocused"] = Paint.Clear;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(box, label);
        return box;
    }

    /** The days most often meant, as one taps them: today, tomorrow, the day after, this Friday, next Monday. */
    private static List<(string Name, string Date)> QuickDays(DateOnly today)
    {
        var weekday = Clock.Weekday(today);
        var friday = today.AddDays((5 - weekday + 7) % 7); var monday = today.AddDays(8 - weekday);
        var days = new List<(string, string)> { ("今天", Clock.Text(today)), ("明天", Clock.Text(today.AddDays(1))), ("后天", Clock.Text(today.AddDays(2))) };
        if (friday > today.AddDays(2)) days.Add(("周五", Clock.Text(friday)));
        if (monday > today.AddDays(2)) days.Add(("下周一", Clock.Text(monday)));
        return days;
    }

    /** Any other day, from a calendar. */
    private static FrameworkElement DatePick(string? date, Action<string> pick)
    {
        var picker = new CalendarDatePicker { PlaceholderText = "其他日期", Height = 32, MinWidth = 120, FirstDayOfWeek = Windows.Globalization.DayOfWeek.Monday, DateFormat = "{month.integer}月{day.integer}日" };
        if (date is not null) picker.Date = new DateTimeOffset(Clock.Parse(date).ToDateTime(TimeOnly.MinValue));
        picker.DateChanged += (_, e) => { if (e.NewDate is { } at) pick(Clock.Text(DateOnly.FromDateTime(at.Date))); };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(picker, "日期");
        return picker;
    }

    /** A time typed as one says it on a clock: 9:30, 930, 21. */
    private static TextBox TimeField(int? minutes, string label, Action<int?> set, bool optional = false)
    {
        var box = Kit.Field(minutes is { } m ? Clock.Hm(m) : "", optional ? "当天结束" : "09:00", label);
        void Commit()
        {
            var text = box.Text.Trim().Replace('：', ':');
            if (text.Length == 0) { if (optional && minutes is not null) set(null); return; }
            var match = System.Text.RegularExpressions.Regex.Match(text, @"^(\d{1,2})(?::?(\d{2}))?$");
            if (!match.Success) { box.Text = minutes is { } back ? Clock.Hm(back) : ""; return; }
            var h = int.Parse(match.Groups[1].Value); var mm = match.Groups[2].Success ? int.Parse(match.Groups[2].Value) : 0;
            if (h > 23 || mm > 59) { box.Text = minutes is { } back ? Clock.Hm(back) : ""; return; }
            if (h * 60 + mm != minutes) set(h * 60 + mm);
        }
        box.LostFocus += (_, _) => Commit();
        box.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { Commit(); e.Handled = true; } };
        return box;
    }
}
