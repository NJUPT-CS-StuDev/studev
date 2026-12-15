using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Windows.Storage.Pickers;
using StuDev.Data;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class PersonalSheet
{
    internal static string When(string at) => DateTimeOffset.Parse(at).ToOffset(TimeSpan.FromHours(8)).ToString("M月d日 HH:mm");
    private static string ExamCount(ExamPlan exams) => string.Join(" · ", new[]
    {
        exams.At == null ? null : $"{When(exams.At)} 导入 {exams.Rows.Count} 场",
        exams.Added is { Count: > 0 } extra ? $"手动添加 {extra.Count} 场" : null
    }.Where(x => x != null));

    internal static IEnumerable<string> Labels(Plan plan, bool exams) => exams
        ? (plan.Exams?.Seats ?? []).Select(x => x.Describe())
        : (plan.Courses?.Rows ?? []).Select(x => $"{x.Name} · {Clock.Weekdays[x.Weekday]} {string.Join("–", x.Periods)} 节 · {x.Location} · 第 {string.Join("、", x.Weeks)} 周 · {x.Teacher}");

    private static TextBlock Note(string text, string colour = "muted") => Kit.Text(text, Role.Label, colour, wrap: true);
    internal static StackPanel Card(string title)
    {
        var body = Kit.Column(12, Pages.SheetHead(Kit.Text(title, Role.Heading, wrap: true), () => App.Window?.Close()));
        body.Padding = new Thickness(24);
        return body;
    }

    internal static void Confirm(string title, string text, Action apply)
    {
        var body = Card(title);
        body.Children.Add(Note(text));
        body.Children.Add(Kit.Line(16, Kit.TextAction("取消", () => App.Window?.Close()), Kit.Action("确认", apply, true)));
        App.Window?.Sheet(body, 480);
    }

    internal static void Error(Exception e)
    {
        var body = Card("操作未完成");
        body.Children.Add(Note(e is InvalidDataException or PlatformFailure or InvalidOperationException ? e.Message : "请检查文件、网络与本机存储，然后重试。", "danger"));
        body.Children.Add(Kit.TextAction("返回日程管理", Open));
        App.Window?.Sheet(body);
    }

    private static void Done() { App.Window?.Close(); Campus.Shared.ReloadPersonal(); }
    internal static void Save(Selection selected, Plan plan)
    {
        if (Campus.Shared.Term is not { } term || Campus.Shared.Selected != selected) { Error(new InvalidOperationException("日程已变化，请重新核对。")); return; }
        try { new PlanStore(term.Term).Save(selected.Local, plan); Done(); }
        catch (Exception e) { Error(e); }
    }

    internal static void Attend(IEnumerable<string> ids, bool attending)
    {
        var campus = Campus.Shared;
        if (campus.Selected is not { } selected || campus.Term is not { } term) return;
        var keys = ids.ToHashSet();
        var mine = selected.Rows.Exams.Where(e => keys.Contains(e.Id)).ToList();
        if (mine.Count > 0)
        {
            try { Save(selected, Reader.Attend(selected.Plan, mine, attending)); }
            catch (InvalidDataException ex) { Error(ex); return; }
        }
        var shared = selected.Reference.Where(e => keys.Contains(e.Id)).Select(ExamAttendance.Key).Distinct().ToDictionary(key => key, _ => attending);
        if (shared.Count > 0 && campus.Preferences.Class is { } klass)
        {
            Choices.ExamChoices(campus.Preferences, term.Term, klass, shared);
            App.Window?.Close();
        }
    }

    public static void Open() => Show("schedule");
    public static void OpenExams() => Show("exams");

    private static void Show(string page)
    {
        var campus = Campus.Shared;
        if (App.Window is not { } window || campus.Selected is not { } selection) return;
        var exams = page == "exams";
        var kind = exams ? "个人考表" : "个人课表";
        var title = page switch
        {
            "sync" => "日程同步",
            "exams" or "courses" => (exams ? selection.Plan.Exams != null : selection.Plan.Courses != null) ? "管理" + kind : "导入" + kind,
            _ => Copy.Schedule("management")
        };
        window.Menu(title, body => Fill(body, page, kind, exams, window));
    }

    private static void Fill(StackPanel body, string page, string kind, bool exams, Shell window)
    {
        var campus = Campus.Shared;
        if (campus.Selected is not { } selection || campus.Term is not { } term || campus.Repository is not { } repo)
        {
            body.Children.Add(Note("正在读取本机日程…"));
            return;
        }
        var local = selection.Local;
        var plan = local.Plan;
        var stamp = exams ? plan.Exams?.At : plan.Courses?.At;
        if (page != "sync") body.Children.Add(Note($"{term.Year}–{term.Year + 1} 学年 · 第{"一二三"[term.Number - 1]}学期"));
        if (page == "schedule")
        {
            var status = local.Owner.Length == 0 ? "未登录" : Copy.Sync(App.Syncing?.Status ?? "off");
            PersonalMenu.Item? morning = null;
            if (campus.Run is { } run)
            {
                var settings = RunSettings.For(campus.Preferences, term.Term, run);
                var info = campus.Classes.FirstOrDefault(c => c.Id == campus.Preferences.Class);
                var grade = int.TryParse(info?.Grade, out var year) ? term.Year - year + 1 : 0;
                var enabled = settings.On ?? (grade is 1 or 2);
                morning = new(() =>
                {
                    enabled = !enabled;
                    campus.Preferences.Set("run", settings with { On = enabled }, StorageJson.Default.RunSettings);
                }, grade is 1 or 2 ? $"本学期 {run.Required} 次" : null, Checked: enabled);
            }
            PersonalMenu.Append(body, "schedule", new()
            {
                ["class"] = new(ClassPicker.Open, Detail: campus.Preferences.Class ?? "未选择"),
                ["lessons"] = new(CourseManager.Open, Copy.Schedule("courseActions")),
                ["labs"] = campus.Preferences.Class == null ? null : new(ProfileMenu.OpenLabs),
                ["run"] = morning,
                ["layers"] = new(() => LayerSheet.Show(campus)),
                ["calendar"] = new(() => CalendarSheet.Show(window, campus), Detail: ".ics"),
                ["courses"] = new(() => Show("courses"), plan.Courses is { } courses ? $"{When(courses.At)} 导入" : Copy.Schedule("courseHint")),
                ["exams"] = new(() => Show("exams"), plan.Exams is { } test ? ExamCount(test) : Copy.Schedule("examHint")),
                ["sync"] = new(() => Show("sync"), Detail: status),
            });
        }
        else if (page is "courses" or "exams")
        {
            if (exams)
            {
                foreach (var (row, index) in (plan.Exams?.Added ?? []).Select((row, i) => (row, i)))
                    body.Children.Add(Kit.Row("编辑", Note(row.Describe(), "ink"), () => ManualExam.Open(term.Term, selection, index)));
            }
            if (stamp != null) body.Children.Add(Note($"上次导入于 {When(stamp)}"));
            body.Children.Add(ExamNotice.Registrar());
            string[] steps = exams ? ["examStart", "exams", "examFile"] : ["courseStart", "courses", "courseFile"];
            for (int i = 0; i < steps.Length; i++) body.Children.Add(Note($"{i + 1}　{Copy.Schedule(steps[i])}", "ink"));
            body.Children.Add(Note(Copy.Schedule("local")));
            body.Children.Add(Kit.Action((stamp == null ? "选择" : "重新导入") + kind, () => Pick(exams), true));
            if (exams) body.Children.Add(Kit.TextAction(Copy.Schedule("addExam"), () => ManualExam.Open(term.Term, selection)));
            if (stamp != null) body.Children.Add(Kit.TextAction("清除" + kind, () =>
                Confirm($"清除{kind}？", "手动添加的安排和原文件都会保留。", () =>
                    Save(selection, exams ? Reader.ForgetExams(plan) : plan with { Courses = null })), colour: "danger"));
        }
        else if (page == "sync") SyncDetails.Append(body, local);

        async void Pick(bool exams)
        {
            try
            {
                var picker = new FileOpenPicker(window.AppWindow.Id) { Title = exams ? "选择个人考表" : "选择个人课表" };
                if (exams)
                {
                    picker.FileTypeFilter.Add(".xlsx");
                    picker.FileTypeFilter.Add(".txt");
                    picker.FileTypeFilter.Add(".dbf");
                }
                else picker.FileTypeFilter.Add(".pdf");
                if (await picker.PickSingleFileAsync() is not { } file) return;
                var draft = await Reader.Open(file.Path, exams, term.Term, plan);
                var before = Labels(plan, exams).ToList();
                var prior = plan.Exams?.Seats.ToList();
                var preview = Card("核对导入内容");
                var content = Kit.Column(10);
                preview.Children.Add(content);
                var rows = await Reader.Project(repo.Stored, draft.Next, new Data.ScheduleReads());
                if (!body.IsLoaded || campus.Selected != selection) return;
                var next = exams ? draft.Next : draft.Next with
                {
                    Courses = draft.Next.Courses! with { Rows = rows.Resolved! }
                };
                ShowDraft(next, rows);
                window.Sheet(preview, 600);

                async void Review(Plan next)
                {
                    if (!preview.IsLoaded) return;
                    content.IsHitTestVisible = false;
                    try
                    {
                        var result = await Reader.Project(repo.Stored, next, new Data.ScheduleReads());
                        if (preview.IsLoaded) ShowDraft(next, result);
                    }
                    catch (Exception ex) { if (preview.IsLoaded) Error(ex); }
                    finally { content.IsHitTestVisible = true; }
                }
                void ShowDraft(Plan next, Projection projection)
                {
                    content.Children.Clear();
                    var after = Labels(next, exams).ToList();
                    if (exams)
                    {
                        content.Children.Add(Kit.Text($"个人考表 · {after.Count} 场", Role.Body, bold: true));
                        if (projection.Matched.Count > 0) content.Children.Add(Note(projection.Matched.Count + " " + Copy.Schedule("reviewMatched")));
                        var pending = projection.Pending;
                        if (pending > 0) content.Children.Add(Note(pending + " " + Copy.Schedule("reviewPending") + "。" + Copy.Schedule("reviewLater"), "ink"));
                        ExamReviews.Append(content, term.Term, next, projection, Review);
                    }
                    else content.Children.Add(Note($"个人课表 {after.Count} 行 · {projection.Local} 条只按个人记录显示。原有课程调整和结课标记保留。"));
                    if (before.Count > 0) content.Children.Add(Note(Copy.Schedule(exams ? "examReplace" : "courseReplace")));
                    foreach (var row in draft.Changes)
                    {
                        if (before.Count > 0) content.Children.Add(Note(Copy.ImportRow(row.Kind) + (row.Hidden ? " · " + Copy.Schedule("stillHidden") : ""),
                            row.Recheck || row.Kind == "removed" ? "danger" : "muted"));
                        content.Children.Add(Note(row.After is { } i ? after[i] : before[row.Before!.Value], "ink"));
                        if (row.Kind == "changed") content.Children.Add(Note(Copy.Schedule("priorTime") + " · " + before[row.Before!.Value]));
                        if (row.Recheck) content.Children.Add(Note(Copy.Schedule(row.Kind == "manual" ? "checkManual"
                            : row.Before is { } n && prior?.ElementAtOrDefault(n)?.Confirmation != null ? "reviewChanged" : "checkChange"), "danger"));
                    }
                    content.Children.Add(Kit.Line(14, Kit.TextAction("取消", window.Back),
                        Kit.Action(exams ? "确认导入个人考表" : "确认导入个人课表", () => { if (content.IsHitTestVisible) Save(selection, next); }, true)));
                }
            }
            catch (Exception e) { Error(e); }
        }
    }
}
