using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Windows.Storage.Pickers;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class PersonalSheet
{
    internal static string When(string at) => DateTimeOffset.Parse(at).ToOffset(TimeSpan.FromHours(8)).ToString("M月d日 HH:mm");
    private static string Describe(Plan? plan)
    {
        if (plan == null || plan.Empty) return "暂无个人日程";
        List<string> parts = [];
        if (plan.Exams is { } exams) parts.Add($"考表 {exams.Rows.Count} 场 · {When(exams.At)} 导入");
        if (plan.Courses is { } courses) parts.Add($"课表 {courses.Rows.Count} 行 · {When(courses.At)} 导入");
        if (plan.Last is { Count: > 0 } last) parts.Add($"{last.Count} 门提前结课");
        return string.Join("\n", parts);
    }

    private static IEnumerable<string> Labels(Plan plan, bool exams) => exams
        ? (plan.Exams?.Rows ?? []).Concat(plan.Exams?.Added ?? []).Select(x => x.Describe())
        : (plan.Courses?.Rows ?? []).Select(x => $"{x.Name} · {Clock.Weekdays[x.Weekday]} {string.Join("–", x.Periods)} 节 · {x.Location} · 第 {string.Join("、", x.Weeks)} 周 · {x.Teacher}");

    private static TextBlock Note(string text, string colour = "muted") => Kit.Text(text, Role.Label, colour, wrap: true);
    private static StackPanel Card(string title)
    {
        var body = Kit.Column(12, Kit.Text(title, Role.Heading, wrap: true));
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

    private static void Error(Exception e)
    {
        var body = Card("操作未完成");
        body.Children.Add(Note(e is InvalidDataException or PlatformFailure or InvalidOperationException ? e.Message : "请检查文件、网络与本机存储，然后重试。", "danger"));
        body.Children.Add(Kit.TextAction("返回我的日程", Open));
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
        if (selected.Plan.Exams != null) Save(selected, selected.Plan.Attending(ids, attending));
        else if (campus.Preferences.Class is { } klass)
        {
            Choices.ExamChoices(campus.Preferences, term.Term, klass, ids.ToDictionary(id => id, _ => attending));
            App.Window?.Close();
        }
    }

    public static void Open()
    {
        var campus = Campus.Shared;
        if (App.Window is not { } window || campus.Selected is not { } selection ||
            campus.Term is not { } term || campus.Repository is not { } repo) return;
        var local = selection.Local;
        var plan = local.Plan;
        var store = new PlanStore(term.Term);
        var body = Card("我的日程");
        body.Children.Add(Note(term.Term + " · " + (local.Revision == null ? "只保存在本机" : local.Dirty ? "等待同步" : "已开启个人日程同步")));
        body.Children.Add(Note(Copy.Schedule("begin")));
        body.Children.Add(Note(Copy.Schedule("exams")));
        body.Children.Add(Kit.Action("选择个人考表", () => Pick(true)));
        if (plan.Exams != null) body.Children.Add(Kit.TextAction("清除个人考表", () =>
            Confirm("清除个人考表？", "将恢复班级参考，原文件不受影响。", () => Save(selection, plan with { Exams = null }))));
        body.Children.Add(Note(Copy.Schedule("courses")));
        var format = Note(Copy.Schedule("sheet"));
        format.Visibility = Visibility.Collapsed;
        body.Children.Add(Kit.TextAction("Excel 课表格式", () => format.Visibility = format.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible));
        body.Children.Add(format);
        body.Children.Add(Kit.Action("选择个人课表", () => Pick(false)));
        if (plan.Courses != null) body.Children.Add(Kit.TextAction("清除个人课表", () =>
            Confirm("清除个人课表？", "将恢复班级课程，原文件不受影响。", () => Save(selection, plan with { Courses = null }))));
        foreach (var (id, end) in plan.Last ?? [])
            body.Children.Add(Kit.Row("", Note($"{end.Name} · {end.Date} 第 {end.Period} 节止 · 撤销结课", "brand"), () => Save(selection, plan.Until(id, null))));
        body.Children.Add(Note("本机 · " + Describe(plan), "ink"));
        body.Children.Add(Note(Copy.Schedule("privacy")));
        if (local.Owner.Length > 0)
        {
            body.Children.Add(Kit.TextAction(local.Revision == null ? "查看云端并选择是否同步" : "管理同步", Compare));
            if (local.Revision != null) body.Children.Add(Kit.TextAction("停止同步", () => { try { store.Stop(local); Done(); } catch (Exception e) { Error(e); } }));
        }
        window.Sheet(body, 560);

        async void Pick(bool exams)
        {
            try
            {
                var picker = new FileOpenPicker(window.AppWindow.Id) { Title = exams ? "选择个人考表" : "选择个人课表" };
                if (!exams) picker.FileTypeFilter.Add(".pdf");
                picker.FileTypeFilter.Add(".xlsx");
                if (await picker.PickSingleFileAsync() is not { } file) return;
                var next = await Reader.Open(file.Path, exams, term.Term, plan);
                var projection = await Reader.Project(repo, next);
                if (!body.IsLoaded || campus.Selected != selection) return;
                var preview = Card("核对导入内容");
                var before = Labels(plan, exams).ToHashSet();
                var after = Labels(next, exams).ToHashSet();
                preview.Children.Add(Note(exams
                    ? $"个人考表 {after.Count} 场 · {projection.Matched.Count} 场与公开表吻合，{projection.Exams.Count - projection.Matched.Count} 场待核对。重新导入会替换先前的个人考表和参加选择。"
                    : $"个人课表 {after.Count} 行 · {projection.Local} 条只按个人记录显示。原有课程调整和结课标记保留。"));
                if (exams) ExamNotice.AppendReviews(preview, projection);
                foreach (var item in before.Except(after)) preview.Children.Add(Note("移除 · " + item, "danger"));
                foreach (var item in after) preview.Children.Add(Note((before.Contains(item) ? "保留 · " : "新增 · ") + item, "ink"));
                preview.Children.Add(Kit.Line(14, Kit.TextAction("取消", Open),
                    Kit.Action(exams ? "确认导入个人考表" : "确认导入个人课表", () => Save(selection, next), true)));
                window.Sheet(preview, 600);
            }
            catch (Exception e) { Error(e); }
        }

        async void Compare()
        {
            try
            {
                var remote = await store.Exchange(local);
                if (!body.IsLoaded || campus.Selected != selection) return;
                var compare = Card("管理同步");
                compare.Children.Add(Note("本机 · " + Describe(plan), "ink"));
                compare.Children.Add(Note("云端 · " + Describe(remote.Plan), "ink"));
                if (local.Revision == null && plan.Empty && remote.Plan == null)
                    compare.Children.Add(Kit.Action("开启本学期同步", () => Apply(() => { store.Adopt(local, remote); return Task.CompletedTask; })));
                if (!plan.Empty) compare.Children.Add(Kit.Action("使用本机并同步", () =>
                    Confirm("使用本机日程？", "覆盖云端当前学期的日程，并开启同步。", () => Apply(() => store.Upload(local, remote.Revision)))));
                if (remote.Plan != null)
                {
                    compare.Children.Add(Kit.Action("使用云端并同步", () =>
                        Confirm("使用云端日程？", "替换本机当前学期的日程，并开启同步。", () => Apply(() => { store.Adopt(local, remote); return Task.CompletedTask; }))));
                    compare.Children.Add(Kit.TextAction("清空云端", () =>
                        Confirm("清空云端并停止同步？", "保留本机记录。其他已同步设备会在下次联网后收到清空操作。", () => Apply(() => store.Clear(local, remote.Revision))), colour: "danger"));
                }
                compare.Children.Add(Kit.TextAction("返回", Open));
                window.Sheet(compare, 520);
            }
            catch (Exception e) { Error(e); }
        }

        async void Apply(Func<Task> change)
        {
            try { await change(); Done(); }
            catch (Exception e) { Error(e); }
        }
    }
}
