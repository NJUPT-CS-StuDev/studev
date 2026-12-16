// The timetable: one's line through the term unfolded as a day, a week, the whole term, or a list of what is to be
// done. TimetableApp.tsx, natively: day, week, term, exams and tasks. Opened on
// someone else (a teacher, a room, a course, a class) it shows their line the same way, without the list of one's own.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

public sealed partial class TimetableScreen : Screen
{
    // At compact widths the semester and date share a dedicated line, independent of title length.
    private sealed partial class SemesterRow : WrapRow
    {
        protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size available)
        {
            var measured = base.MeasureOverride(available);
            return double.IsFinite(available.Width) ? new(available.Width, measured.Height) : measured;
        }
    }

    private static readonly (string Key, string Label)[] Scales = [("day", "天"), ("week", "周"), ("term", "学期"), ("exam", "考试"), ("list", Copy.Schedule("todo"))];
    private readonly Campus campus = Campus.Shared;
    private readonly DispatcherTimer clock = new() { Interval = TimeSpan.FromSeconds(30) };
    private string scale = "week";
    private DateOnly? picked;
    private Moment now = Moment.Now();
    private int calendarBoundary = 1440;
    private Action? refreshTimeline;
    private readonly HashSet<(string, string?)> openPractices = [];
    private bool wide = true;
    private string? keyboardGroup;
    /** Room for a task open beside the list. */
    private bool roomy = true;
    private readonly Dictionary<(Who? Who, string Term, string Scale), double> scroll = new();
    private ScrollViewer? frame;
    private (Who? Who, string Term, string Scale) frameView;
    private Data.Repository? showing;
    private bool reference;
    private string termMode = "course";
    private (string Scale, DateOnly? Day, string Mode)? myView;
    /** Whose timetable this is when it is not one's own, and their line once it is gathered. */
    private Who? who;
    private CampusLine? others;
    private string? othersError;
    private (Data.Repository Repository, string? Class)? recordKey;
    private Data.ExamRecord? examRecord;
    private string? examVersion;
    private string? recordError;
    private string? preview;
    private List<Data.TeachingMeeting>? previewRows;
    private string? previewError;

    public TimetableScreen()
    {
        // The bundled timetable can be ready before WinUI attaches this page.
        // Either arrival order must draw it without waiting for the online refresh.
        Loaded += (_, _) => Draw();
        Unloaded += (_, _) => campus.ShowDate(null);
        campus.Changed += () => DispatcherQueue.TryEnqueue(Draw);
        Paint.Turned += Draw;
        clock.Tick += (_, _) =>
        {
            var next = Moment.Now();
            if (!IsLoaded || next == now) return;
            // Replacing the tree detaches a flyout from its anchor and interrupts typing.
            // Keep the previous instant so the next tick still sees any crossed boundary.
            if (VisualTreeHelper.GetOpenPopupsForXamlRoot(XamlRoot).Count != 0
                || FocusManager.GetFocusedElement(XamlRoot) is TextBox) return;
            var previous = now;
            now = next;
            if (next.Date == previous.Date && scale is "day" or "week")
                refreshTimeline?.Invoke();
            else if (next.Date != previous.Date || scale == "list" || next.Min >= calendarBoundary || next.Min < previous.Min)
                Draw();
        };
        clock.Start();
        SizeChanged += (_, e) =>
        {
            var width = e.NewSize.Width;
            var layout = (width >= 900, width >= 1100);
            if (layout == (wide, roomy)) return;
            (wide, roomy) = layout;
            Draw();
        };
        KeyboardAcceleratorPlacementMode = KeyboardAcceleratorPlacementMode.Hidden;
        Key(Windows.System.VirtualKey.Left, () => Shift(-1));
        Key(Windows.System.VirtualKey.Right, () => Shift(1));
        Key(Windows.System.VirtualKey.T, () => { picked = null; Draw(); });
        foreach (var (key, view) in new[] { (Windows.System.VirtualKey.D, "day"), (Windows.System.VirtualKey.W, "week"), (Windows.System.VirtualKey.S, "term"), (Windows.System.VirtualKey.E, "exam"), (Windows.System.VirtualKey.L, "list") })
            Key(key, () => { if (ScalesShown.Any(s => s.Key == view) && scale != view) Show(view); });
        Key(Windows.System.VirtualKey.N, () => { if (who is null) TaskSheet.New(campus, now); }, Windows.System.VirtualKeyModifiers.Control);
        Key(Windows.System.VirtualKey.Escape, () => { if (who is not null) Mine(); });
        PointerWheelChanged += (_, e) =>
        {
            if (!e.KeyModifiers.HasFlag(Windows.System.VirtualKeyModifiers.Control)) return;
            if (scale is "exam" or "list") return;
            var shown = Scales[..3];
            var at = Array.FindIndex(shown, s => s.Key == scale) + (e.GetCurrentPoint(this).Properties.MouseWheelDelta < 0 ? 1 : -1);
            if (at >= 0 && at < shown.Length) Show(shown[at].Key);
            e.Handled = true;
        };
        _ = campus.Load();
    }

    private void Key(Windows.System.VirtualKey key, Action act, Windows.System.VirtualKeyModifiers modifiers = Windows.System.VirtualKeyModifiers.None)
    {
        var accelerator = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        accelerator.Invoked += (_, e) =>
        {
            var focused = FocusManager.GetFocusedElement(XamlRoot);
            if (App.Window?.SheetOpen == true || focused is TextBox) return;
            if (focused is SelectionButton && key is Windows.System.VirtualKey.Left or Windows.System.VirtualKey.Right) return;
            act();
            e.Handled = true;
        };
        KeyboardAccelerators.Add(accelerator);
    }

    private (string Key, string Label)[] ScalesShown => who is null ? Scales : Scales[..^1];

    private void Show(string view)
    {
        reference = false;
        scale = view;
        termMode = "course";
        Draw();
    }

    public override void Shown(object? argument)
    {
        if (argument is Uri address)
        {
            var query = System.Web.HttpUtility.ParseQueryString(address.Query);
            var value = query["who"]?.Split(':', 2);
            var destination = value is { Length: 2 } && value[0] is "class" or "course" or "teacher" or "room" ? new Who(value[0], value[1]) : null;
            if (destination is not null && who is null) myView = (scale, picked, termMode);
            if (who != destination) { who = destination; others = null; othersError = null; showing = null; }
            scale = Scales.Any(item => item.Key == query["scale"]) ? query["scale"]! : "week";
            picked = DateOnly.TryParseExact(query["t"], "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var linkedDate) ? linkedDate : null;
            termMode = scale == "term" && query["mode"] == "run" ? "run" : "course";
            preview = query["preview"]; previewRows = null; previewError = null;
            if (preview is not null) showing = null;
        }
        if (argument is DateOnly date) { who = null; others = null; preview = null; previewRows = null; picked = date; scale = "week"; }
        if (argument is "exams") { who = null; others = null; preview = null; previewRows = null; scale = "exam"; termMode = "course"; }
        if (argument is Who) { preview = null; previewRows = null; }
        if (argument is Who next && next != who) {
            if (who is null) myView = (scale, picked, termMode);
            who = next; others = null; othersError = null; scale = "week"; termMode = "course"; showing = null;
        }
        now = Moment.Now(); Draw();
    }

    private async Task GatherPreview(string id)
    {
        var source = showing;
        try {
            var rows = campus.Repository is { } repo ? (await repo.Meetings()).Where(meeting => meeting.TeachingClass.Id == id).ToList() : [];
            if (preview != id || source != showing) return;
            previewRows = rows;
            if (rows.Count == 0) previewError = "没找到这个教学班";
        }
        catch (Exception error) when (error is HttpRequestException or IOException or TaskCanceledException or System.Text.Json.JsonException) {
            if (preview != id || source != showing) return;
            previewError = "预览暂时无法加载";
        }
        DispatcherQueue.TryEnqueue(Draw);
    }

    private async void Gather(Who next)
    {
        var source = showing;
        try
        {
            var line = await campus.LineOf(next);
            if (who != next || source != showing) return;
            others = line;
        }
        catch (Exception error) when (error is System.Net.Http.HttpRequestException or IOException or TaskCanceledException or System.Text.Json.JsonException)
        {
            if (who != next || source != showing) return;
            othersError = "这份课表暂时无法加载，请检查网络后重试。";
        }
        Draw();
    }

    private async Task GatherRecord(Data.Repository repository, string? klass)
    {
        try {
            var record = await repository.ExamRecord(klass);
            if (recordKey != (repository, klass)) return;
            examRecord = record;
        }
        catch (Exception error) when (error is System.Net.Http.HttpRequestException or IOException or TaskCanceledException or System.Text.Json.JsonException) {
            if (recordKey != (repository, klass)) return;
            recordError = "更新记录暂时无法加载";
        }
        if (scale is "term" or "exam") DispatcherQueue.TryEnqueue(Draw);
    }

    /** Back to one's own timetable. */
    private void Mine()
    {
        who = null; others = null; othersError = null; preview = null; previewRows = null;
        (scale, picked, termMode) = myView ?? ("week", null, "course");
        Draw();
    }

    private void Shift(int direction)
    {
        if (scale is not ("day" or "week") || (who is null ? campus.Line : others) is not { } line) return;
        picked = Day(line.Visible()).AddDays(direction * (scale == "week" ? 7 : 1));
        Draw();
    }

    private DateOnly Day(CampusLine line) => picked ?? (scale == "week" ? line.WeekShown(now) : now.Date);

    private void Draw()
    {
        if (!IsLoaded) return;
        refreshTimeline = null;
        campus.ShowDate(picked);
        if (frame is not null) scroll[frameView] = frame.VerticalOffset;
        frame = null;
        Children.Clear();
        if (campus.Error is { } error && campus.Line is null && campus.Repository is null)
        {
            Children.Add(Pages.Frame(Pages.Empty(error, Kit.TextAction("重试", () => { campus.Retry(); Draw(); }, Icons.Again))));
            return;
        }
        if (campus.Repository is null) return;
        if (showing != campus.Repository)
        {
            showing = campus.Repository;
            others = null; othersError = null;
            previewRows = null; previewError = null;
            if (who is { } target) Gather(target);
            if (preview is not null) _ = GatherPreview(preview);
        }
        if (who is { } other)
        {
            if (othersError is { } message) { Children.Add(Pages.Frame(Pages.Empty(message, Kit.TextAction("重试", () => { othersError = null; Gather(other); Draw(); }, Icons.Again)))); return; }
            if (others is null) { Children.Add(Pages.Frame(Pages.Header(other.Title, "正在加载课表…", Kit.Button("我的课表", Mine)))); return; }
            if (scale == "list") scale = "week";
        }
        if ((who is null ? campus.Line : others) is not { } line || campus.Term is not { } term) return;
        var mine = who is null;
        reference &= mine && scale == "exam" && campus.Selected is { Plan.Exams: not null, Reference.Count: > 0 };
        if (reference) line = new CampusLine(line.Term, line.Periods, [], [], campus.Selected!.Reference, line.Holidays, line.Calendar);
        var display = line.Visible();
        var recordClass = mine ? campus.Preferences.Class : who!.Type == "class" ? who.Id : null;
        var withRecord = scale == "exam" || scale == "term" && recordClass is not null;
        if (withRecord && recordKey != (campus.Repository, recordClass)) {
            recordKey = (campus.Repository, recordClass); examRecord = null; recordError = null; examVersion = null;
            _ = GatherRecord(campus.Repository, recordClass);
        }

        var day = Day(display);
        var ahead = picked is null ? (Clock.WeekStart(day).DayNumber - Clock.WeekStart(now.Date).DayNumber) / 7 : 0;
        var week = line.WeekOf(day); var nowWeek = line.WeekOf(now.Date);
        var monday = Clock.WeekStart(day);
        var yearName = $"{term.Year}–{term.Year + 1} 学年";
        var last = scale == "term" ? line.LastLesson() : null;
        var pending = line.Tasks.Count(t => t.Parent is null && t.Done is null && t.Deleted != true);
        var title = who is { } named ? named.Title : scale switch { "list" => Copy.Schedule("todo"), "exam" => "考试", "term" => yearName, "week" => week is { } w ? $"第 {w} 周" : "假期", _ => $"{Clock.DateLabel(day)} {Clock.Weekdays[Clock.Weekday(day)]}" };
        var agenda = Exams.Agenda(line.Exams, now);
        calendarBoundary = agenda.Next;
        if (scale == "term" && mine && campus.Run is { } rule)
            foreach (var minute in rule.Time.Select(Clock.Minutes))
                if (minute > now.Min) calendarBoundary = Math.Min(calendarBoundary, minute);
        var examsAhead = agenda.Upcoming.Count;
        var terms = campus.Calendar.Where(t => t.Schedule != null).ToList();
        var active = CampusDay.SemesterOn(terms, now.Date);
        var selected = CampusDay.SemesterOn(terms, picked ?? now.Date);
        var duration = selected?.Weeks ?? term.Weeks.Count;
        var label = TermView.TermName(term.Number);
        void Choose(string start)
        {
            var target = terms.First(t => t.Start == start);
            if (selected == target) return;
            preview = null; previewRows = null; reference = false;
            RememberKeyboard("semester");
            picked = CampusDay.LandOn(target, active, now.Date);
            Draw();
        }
        void RememberKeyboard(string group)
        {
            keyboardGroup = FocusManager.GetFocusedElement(XamlRoot) is Control { FocusState: FocusState.Keyboard } ? group : null;
        }
        var semester = scale == "list" || selected == null || terms.Count < 2 ? null :
            Kit.TextPicker("切换学期", terms.Select(t => new Option(t.Start, TermView.TermName(t.Number),
                Note: t == active ? "本学期" : null)).ToList(), selected.Start, Choose);
        var subtitle = scale switch
        {
            "list" => pending > 0 ? $"{pending} 项待办" : "暂无待办",
            "exam" when mine => semester != null ? yearName : $"{yearName} · {label}",
            "exam" => campus.Repository.ExamTerm is null ? Copy.Schedule("examUnpublished") : $"公开考表 · 显示 {examsAhead} 场",
            "term" => $"{(nowWeek is { } n && n <= duration ? $"第 {n} / {duration} 周" : $"{duration} 周")}{(last is { } l ? $" · 课上到 {Clock.DateLabel(l)}" : "")}",
            "week" => $"{(ahead == 1 ? "下周 · " : ahead > 1 ? $"{ahead} 周后 · " : "")}{Clock.DateLabel(monday)} – {Clock.DateLabel(monday.AddDays(6))}",
            _ => week is { } dw ? $"第 {dw} 周" : "假期",
        };
        if (wide && mine && scale is not ("exam" or "list") && campus.Preferences.Class != null) subtitle += $" · {campus.Preferences.Class}";
        var unconfigured = mine && campus.Preferences.Class == null && campus.Selected is { Plan.Imported: false, Uncut.Count: 0 }
            && preview == null;
        var actions = new List<UIElement>();
        if (mine)
        {
            actions.Add(Kit.Button(Copy.Schedule("management"), Personal.PersonalSheet.Open));
            if (scale == "list") actions.Add(Kit.Button(Copy.Schedule("newTodo"), () => TaskSheet.New(campus, now), Icons.Plus, 20));
        }
        else actions.Add(Kit.Button("我的课表", Mine));

        void EditRuns(string mode) { termMode = mode; Draw(); }
        UIElement? toolbar = null;
        if (scale is "day" or "week")
            toolbar = Kit.Line(0,
                Kit.Button("上一个", () => Shift(-1), Icons.Back, iconOnly: true),
                Kit.Button("今天", () => { picked = now.Date; preview = null; previewRows = null; Draw(); }),
                Kit.Button("下一个", () => Shift(1), Kit.Chevron, iconOnly: true));
        else if (scale == "term" && mine && campus.Run != null)
        {
            bool editing = termMode == "run";
            toolbar = Kit.Action(editing ? "完成" : "排早锻炼", () => EditRuns(editing ? "course" : "run"), go: editing);
        }

        var tabs = Kit.Tabs(ScalesShown, scale, next => { RememberKeyboard("scale"); Show(next); },
            separateBefore: "list", label: "日程视图");
        UIElement? scope = semester;
        if (!wide && semester != null)
        {
            scope = new SemesterRow
            {
                Gap = Paint.Number("space", "m"),
                Children = { semester, Kit.Text(subtitle, Role.Label, "muted", wrap: true) }
            };
        }
        var header = new PageHeader(title, scope is SemesterRow ? null : subtitle, scope, Kit.Picks(actions.ToArray()), tabs, toolbar)
        {
            Margin = new Thickness(0, 0, 0, Paint.Number("space", scale == "week" ? "m" : "l"))
        };
        var page = Kit.Column(0, header);
        if (keyboardGroup != null)
        {
            FrameworkElement? group = keyboardGroup == "semester" ? semester : tabs;
            keyboardGroup = null;
            if (group != null) group.Loaded += (_, _) =>
            {
                if (!group.IsLoaded || App.Window?.SheetOpen == true) return;
                if (group == semester) semester.Focus(FocusState.Keyboard);
                else tabs.FocusSelection();
            };
        }
        if (mine && campus.Selected is { } enrollment)
        {
            var missing = campus.Missing;
            List<string> gaps = [];
            if (missing.Contains(Data.ScheduleSource.Courses) && enrollment.Plan.Courses is null) gaps.Add("课表");
            if (missing.Contains(Data.ScheduleSource.Exams) && enrollment.Plan.Exams?.At is null) gaps.Add("考试");
            if (missing.Contains(Data.ScheduleSource.Labs)) gaps.Add("实验");
            var notice = gaps.Count > 0 ? string.Join("、", gaps) + Copy.Schedule("unread")
                : missing.Contains(Data.ScheduleSource.Added) ? Copy.Schedule("missingCourse")
                : missing.Contains(Data.ScheduleSource.Saved) ? Copy.Schedule("savedCourse") : null;
            if (notice != null)
            {
                var message = new StatusView();
                message.Show(MessageKind.Warning, notice, Copy.Schedule("retry"), () => { _ = campus.Refresh(); });
                page.Children.Add(message);
            }
        }
        if (preview is { } previewId) {
            var words = previewRows is { Count: > 0 } ? $"预览 · {Names.Course(previewRows[0].Course.Name)}" : previewError ?? "正在加载课表预览…";
            var previewBar = Kit.Column(8, Kit.Text(words, Role.Body, bold: true));
            var buttons = Kit.Line(12, Kit.TextAction("取消预览", () => { preview = null; previewRows = null; Draw(); }));
            if (previewRows is { Count: > 0 } rows) {
                var own = campus.BaseMeetings.Any(meeting => meeting.TeachingClass.Id == previewId);
                var edits = Me.Choices.Edits(campus.Preferences, term.Term);
                if (own && !edits.Hidden.Contains(previewId) || edits.Added.Contains(previewId)) buttons.Children.Add(Kit.Text("已在我的课表", Role.Label, "muted"));
                else buttons.Children.Add(Kit.Action(own ? "恢复到课表" : "加入课表", () => {
                    preview = null; previewRows = null;
                    if (own) Me.Choices.Restore(campus.Preferences, term.Term, previewId); else Me.Choices.Add(campus.Preferences, term.Term, rows);
                    Draw();
                }, go: true));
            } else if (previewError is not null) buttons.Children.Add(Kit.TextAction("重试", () => { previewError = null; _ = GatherPreview(previewId); Draw(); }, Icons.Again));
            previewBar.Children.Add(buttons); previewBar.Margin = new Thickness(0, 0, 0, 18); page.Children.Add(previewBar);
        }
        void Open(LineEvent e) { if (e.Task is { } task) TaskSheet.Open(campus, task.Id, now); else Events.Open(campus, e, now, !mine || reference ? line : null); }
        void OpenTask(World.PersonalTask task) => TaskSheet.Open(campus, task.Id, now);
        var record = withRecord ? examRecord : null;
        var hidden = mine && CampusLine.LayerOrder.All(line.HiddenLayers.Contains);
        var empty = hidden && scale is ("week" or "day") && previewRows is not { Count: > 0 };
        if (empty)
            page.Children.Add(Pages.Empty(Copy.Layer("hidden"), Kit.TextAction(Copy.Layer("choose"), () => LayerSheet.Show(campus))));
        if (!empty && scale == "week")
        {
            var sheet = new Grid();
            sheet.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            sheet.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            sheet.Children.Add(page);
            FrameworkElement Week()
            {
                var grid = WeekView.Make(display, day, now, wide, Open, OpenTask, line, previewRows ?? [],
                    date => { picked = date; Show("day"); }, mine ? () => LayerSheet.Show(campus) : null, unconfigured);
                Grid.SetRow(grid, 1);
                return grid;
            }
            sheet.Children.Add(Week());
            // Keep the header and its menu attached. Only a change of week needs a new title.
            refreshTimeline = () =>
            {
                if (Day(display) != day) Draw();
                else if (Clock.WeekStart(now.Date) == monday) sheet.Children[1] = Week();
            };
            var column = Pages.Centre(sheet, 1040);
            column.Padding = new Thickness(wide ? 24 : 14, 18, wide ? 24 : 14, 16);
            Children.Add(column);
            return;
        }
        if (!empty && scale == "day")
        {
            FrameworkElement Today() => DayView.Make(display, day, now, Open, OpenTask, date => { picked = date == now.Date ? null : date; Draw(); }, mine);
            var index = page.Children.Count;
            page.Children.Add(Today());
            if (day == now.Date) refreshTimeline = () => page.Children[index] = Today();
        }
        else if (!empty) page.Children.Add(scale switch
        {
            "term" or "exam" => TermView.Make(line, display, recordClass, openPractices, mine, reference, () => { reference = !reference; Draw(); }, now, scale == "exam", wide, termMode, EditRuns, () => Show("exam"), date => { picked = date; Show("week"); }, Open, record, examVersion, value => examVersion = value),
            _ => ListView.Make(campus, line, now, OpenTask, roomy),
        });
        if (scale == "exam" && recordError is { } recordMessage) page.Children.Add(Kit.TextAction($"{recordMessage} · 重试", () => { recordError = null; _ = GatherRecord(campus.Repository, recordClass); Draw(); }));
        var nextFrame = Pages.Frame(page, padding: wide ? 24 : 14);
        frame = nextFrame;
        frameView = (who, term.Term, scale);
        var keep = scroll.GetValueOrDefault(frameView);
        if (keep > 0) nextFrame.Loaded += (_, _) => nextFrame.ChangeView(null, keep, null, true);
        Children.Add(nextFrame);
    }
}
