using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;

namespace StuDev.Timetable.Personal;

internal static class ExamNotice
{
    private static TextBlock Note(string value, string colour = "muted") => Kit.Text(value, Role.Label, colour, wrap: true);
    private static string Label(Exam e) => $"{e.Course.Name} · {e.Date} {e.Start}–{e.End} · {e.Campus} {e.Location}";

    public static StackPanel Make(Selection selected, string term, bool showClass, Action change)
    {
        var body = Kit.Column(6);
        body.Margin = new Thickness(0, 0, 0, 16);
        var notice = $"exams-{term}.seen";
        if (term == Copy.Schedule("noticeTerm") && Storage.Read(notice) == null)
        {
            var note = Kit.Column(6, Kit.Text(Copy.Schedule("noticeTitle"), Role.Body, bold: true, wrap: true),
                Note(Copy.Schedule("notice")));
            note.Children.Add(Kit.Line(16,
                Kit.TextAction("查看学校通知 ↗", () => App.OpenLink(Copy.Schedule("noticeUrl"))),
                Kit.TextAction("我知道了", () => { note.Visibility = Visibility.Collapsed; Storage.Write(Storage.PathFor(notice), "1"); }, colour: "muted")));
            body.Children.Add(note);
        }
        var rows = selected.Rows;
        var imported = selected.Plan.Exams;
        var actions = Kit.Line(14, Kit.Text(imported != null && !showClass ? "我的考试" : "班级参考", Role.Body, bold: true));
        if (imported != null && selected.Reference.Count > 0)
            actions.Children.Add(Kit.TextAction(showClass ? "查看我的考试" : "查看班级参考", change));
        actions.Children.Add(Kit.TextAction(imported == null ? "导入个人考表" : "管理个人考表", PersonalSheet.Open));
        body.Children.Add(actions);
        body.Children.Add(Note(imported == null ? Copy.Schedule("reference")
            : $"个人考表于 {PersonalSheet.When(imported.At)} 导入，{rows.Matched.Count} 场与公开表吻合。切换视图不改变提醒。"));
        body.Children.Add(Note(Copy.Schedule("official")));
        foreach (var review in rows.Reviews)
        {
            var reason = review.Reason switch
            {
                "different" => Copy.Schedule("different"),
                "unlisted" => Copy.Schedule("unlisted"),
                _ => Copy.Schedule("ambiguous"),
            };
            body.Children.Add(Note("待核对 · " + reason, "danger"));
            body.Children.Add(Note("个人记录 · " + Label(rows.Exams.First(x => x.Id == review.Id)), "ink"));
            foreach (var option in review.Options) body.Children.Add(Note("公开安排 · " + option, "ink"));
            body.Children.Add(Note(Copy.Schedule("verify")));
        }
        var extra = selected.Reference.Where(e => !rows.Matched.Contains(e.Id)).ToList();
        if (imported != null && extra.Count > 0)
        {
            var list = new StackPanel { Visibility = Visibility.Collapsed };
            body.Children.Add(Kit.TextAction($"班级另有 {extra.Count} 场未列入个人考表", () =>
                list.Visibility = list.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible));
            foreach (var e in extra)
            {
                if (Seat.From(e) is not { } row) { list.Children.Add(Note(Label(e))); continue; }
                list.Children.Add(Kit.Row("加入", Note(Label(e), "ink"), () =>
                    PersonalSheet.Confirm("已在教务系统确认参加？", Label(e), () => PersonalSheet.Save(selected,
                        selected.Plan with { Exams = imported with { Added = [.. imported.Added ?? [], row] } }))));
            }
            body.Children.Add(list);
        }
        return body;
    }
}
