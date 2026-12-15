using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class ExamNotice
{
    private static TextBlock Note(string value, string colour = "muted") => Kit.Text(value, Role.Label, colour, wrap: true);
    private static string Label(Exam e) => $"{e.Course.Name} · {e.Date} {e.Start}–{e.End} · {Exams.WrittenPlace(e.Campus, e.Location)}";

    internal static StackPanel Registrar() => Kit.Line(12,
        Kit.TextAction(Copy.Schedule("registrar") + " ↗", () => App.OpenLink(Copy.Schedule("registrarUrl"))),
        Kit.TextAction(Copy.Schedule("portal") + " ↗", () => App.OpenLink(Copy.Schedule("portalUrl"))));

    private static void Explain(bool updated)
    {
        var body = Kit.Column(10, Pages.SheetHead(Pages.SheetTitle("怎样核对自己的考试？"), () => App.Window?.Close()));
        body.Padding = new Thickness(24);
        if (updated)
        {
            body.Children.Add(Kit.Text(Copy.Schedule("noticeTitle"), Role.Body, bold: true, wrap: true));
            foreach (var key in new[] { "notice", "change", "school", "college" }) body.Children.Add(Note(Copy.Schedule(key)));
            body.Children.Add(Kit.Text("班级参考从哪里来？", Role.Body, bold: true));
            body.Children.Add(Note(Copy.Schedule("why")));
        }
        body.Children.Add(Kit.Text("到教务系统逐场核对", Role.Body, bold: true));
        body.Children.Add(Note(Copy.Schedule("path"), "ink"));
        body.Children.Add(Registrar());
        body.Children.Add(Note(Copy.Schedule("official")));
        App.Window?.Sheet(body, 520);
    }

    public static Border Announcement(string term, bool mine, ExamRecord? record)
    {
        var updated = term == Copy.Schedule("noticeTerm");
        var key = $"exams-{term}.seen";
        var expanded = updated && !mine && Storage.Read(key) != "1";
        var body = Kit.Column(6);
        void Draw()
        {
            body.Children.Clear();
            if (expanded)
            {
                body.Children.Add(Kit.Text(Copy.Schedule("noticeTitle"), Role.Body, bold: true, wrap: true));
                body.Children.Add(Note(Copy.Schedule("notice") + Copy.Schedule("temporary"), "ink"));
            }
            if (mine) body.Children.Add(Note(Copy.Schedule("personal"), "ink"));
            else
            {
                body.Children.Add(Kit.Text(Copy.Schedule("reference"), Role.Label, bold: true, wrap: true));
                body.Children.Add(Note(Copy.Schedule("check"), "ink"));
            }
            var notices = Kit.Line(12, Kit.TextAction(Copy.Schedule("registrar") + " ↗", () => App.OpenLink(Copy.Schedule("registrarUrl"))));
            if (record?.Sources.Max(s => s.Published?[..10]) is { } day)
            {
                var urls = record.Sources.Where(s => s.Published?.StartsWith(day, StringComparison.Ordinal) == true).Select(s => s.Notice).Distinct().ToList();
                foreach (var url in urls)
                {
                    var number = urls.Count > 1 ? $" {urls.IndexOf(url) + 1}" : "";
                    notices.Children.Add(Kit.TextAction(Exams.Time(day) + Copy.Schedule("publicNotice") + number + " ↗", () => App.OpenLink(url)));
                }
            }
            body.Children.Add(notices);
            var links = Kit.Line(12, Kit.TextAction(Copy.Schedule(updated ? "changesGuide" : "checkGuide"), () => Explain(updated)));
            if (updated && !mine) links.Children.Add(Kit.TextAction(expanded ? "收起" : "展开公告", () =>
            {
                expanded = !expanded;
                Storage.Write(Storage.PathFor(key), expanded ? "0" : "1");
                Draw();
            }, colour: "muted"));
            body.Children.Add(links);
        }
        Draw();
        return new Border { Background = mine ? Paint.Brush("surfaceSunken") : Paint.Faded("exam", .1),
            CornerRadius = new CornerRadius(12), Padding = new Thickness(14, 12, 14, 8), Child = body };
    }

    public static StackPanel Make(Selection selected, string term, ExamRecord? record, bool published, bool showClass, string? klass, List<Exam> upcoming, int hidden, Action change)
    {
        var body = Kit.Column(7);
        body.Margin = new Thickness(0, 0, 0, 16);
        var rows = selected.Rows;
        var imported = selected.Plan.Exams;
        var mine = imported != null && !showClass;
        var mixed = mine && imported!.At == null && rows.Retained is { Count: > 0 };
        var prompt = mine || selected.Reference.Count > 0 ? null : !published ? Copy.Schedule("examNoPublic")
            : klass == null ? Copy.Schedule("examStartLocal")
            : record == null ? Copy.Schedule("examCheckClass") : Copy.Schedule("examNoReference");
        var count = upcoming.Count;
        var manual = mixed ? upcoming.Count(e => rows.Exams.Any(x => x.Id == e.Id)) : 0;
        var title = Copy.Schedule(mixed ? "examMixed" : mine || prompt != null ? "examMine" : "examClass");
        var status = prompt != null || mixed || count == 0 && hidden > 0 ? ""
            : count > 0 ? $" · {count} 场待考" : $" · {Copy.Schedule("examNoneAhead")}";
        body.Children.Add(Kit.Text(title + status, Role.Heading, wrap: true));
        var source = prompt ?? (!mine ? klass : imported!.At is { } stamp ? $"{PersonalSheet.When(stamp)} 导入"
            : mixed ? count == 0 ? Copy.Schedule("examNoneAhead") : $"{Copy.Schedule("examManual")} {manual} 场 · {Copy.Schedule("examClass")} {count - manual} 场"
            : Copy.Schedule("examManual"));
        body.Children.Add(Note(source + (hidden > 0 ? $" · 另有 {hidden} 场已隐藏" : "") + (showClass ? " · 个人提醒不变" : "")));
        var actions = new WrapRow();
        if (!showClass) actions.Children.Add(Kit.TextAction(Copy.Schedule("addExam"), () => ManualExam.Open(term, selected)));
        if (imported != null && selected.Reference.Count > 0)
            actions.Children.Add(Kit.TextAction(showClass ? "回到我的考试" : "查看班级参考", change));
        actions.Children.Add(Kit.Button(imported == null ? "导入个人考表" : "管理个人考表", PersonalSheet.OpenExams));
        body.Children.Add(actions);
        if (mine) ExamReviews.Append(body, term, selected.Plan, rows, next => PersonalSheet.Save(selected, next));
        body.Children.Add(Announcement(term, mine && imported?.At != null, record));
        if (!showClass) _ = RelatedExams.Show(body, selected, term);
        var extra = selected.Reference.Where(e => !rows.Matched.Contains(e.Id)).ToList();
        if (imported?.At != null && extra.Count > 0)
        {
            var list = new StackPanel { Visibility = Visibility.Collapsed };
            body.Children.Add(Kit.TextAction($"班级考表里还有 {extra.Count} 场", () =>
                list.Visibility = list.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible));
            foreach (var e in extra)
            {
                if (Seat.From(e) is not { } row) { list.Children.Add(Note(Label(e))); continue; }
                if (rows.Exams.Any(mine => mine.Course.Code == row.Code))
                {
                    list.Children.Add(Note(Label(e) + " · " + Copy.Schedule("sameCourse")));
                    continue;
                }
                list.Children.Add(Kit.Row("加入", Note(Label(e), "ink"), () => RelatedExams.Confirm(term, selected, row)));
            }
            body.Children.Add(list);
        }
        return body;
    }
}
