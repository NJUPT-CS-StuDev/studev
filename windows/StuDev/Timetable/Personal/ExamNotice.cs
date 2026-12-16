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

    internal static UIElement Link(SchoolLink link) => Kit.TextAction(link.Label + " ↗", () => App.OpenLink(link.Url));

    public static Border Announcement(CampusGuide guide, string term, bool mine)
    {
        var body = Kit.Column(6);
        var edition = guide.Edition(term, mine);
        if (edition != null)
        {
            var key = $"exams-{term}.seen";
            var expanded = Storage.Read(key) != edition;
            var note = Kit.Column(6);
            foreach (var paragraph in guide.Notices[term]) note.Children.Add(Note(paragraph, "ink"));
            note.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
            body.Children.Add(Kit.Disclosure(guide.Title, expanded, open =>
            {
                note.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
                Storage.Write(Storage.PathFor(key), open ? "" : edition);
            }, Kit.Text(guide.Title, Role.Body, bold: true, wrap: true)));
            body.Children.Add(note);
        }
        body.Children.Add(Note(mine ? guide.Personal : guide.Check, "ink"));
        body.Children.Add(new WrapRow { Gap = 12, Children = { Link(guide.Bulletin), Link(guide.Registrar) } });
        return new Border { Background = edition == null ? Paint.Brush("surfaceSunken") : Paint.Faded("exam", .1),
            CornerRadius = new CornerRadius(12), Padding = new Thickness(14, 12, 14, 8), Child = body };
    }

    public static StackPanel Make(Selection selected, CalendarFile calendar, string term, ExamRecord? record, bool published, bool showClass, string? klass, List<Exam> upcoming, int hidden, Action change)
    {
        var body = Kit.Column(7);
        body.Margin = new Thickness(0, 0, 0, 16);
        var guide = calendar.Guide;
        var rows = selected.Rows;
        var imported = selected.Plan.Exams;
        var mine = imported != null && !showClass;
        var mixed = mine && imported!.At == null && rows.Retained is { Count: > 0 };
        var noReference = !mine && selected.Reference.Count == 0;
        var prompt = !noReference ? null
            : !published ? Copy.Schedule("examUnpublished") + (calendar.Advice("examNoPublic") is { } tip ? "。" + tip : "")
            : klass == null ? calendar.Advice("examStartLocal")
            : record == null ? Copy.Schedule("examCheckClass") : guide.Missing;
        var count = upcoming.Count;
        var manual = mixed ? upcoming.Count(e => rows.Exams.Any(x => x.Id == e.Id)) : 0;
        var title = Copy.Schedule(mixed ? "examMixed" : mine || noReference ? "examMine" : "examClass");
        var status = noReference || mixed || count == 0 && hidden > 0 ? ""
            : count > 0 ? $" · {count} 场待考" : $" · {Copy.Schedule("examNoneAhead")}";
        body.Children.Add(Kit.Text(title + status, Role.Heading, wrap: true));
        var source = prompt ?? (!mine ? klass : imported!.At is { } stamp ? $"{PersonalSheet.When(stamp)} 导入"
            : mixed ? count == 0 ? Copy.Schedule("examNoneAhead") : $"{Copy.Schedule("examManual")} {manual} 场 · {Copy.Schedule("examClass")} {count - manual} 场"
            : Copy.Schedule("examManual"));
        if (source != null) body.Children.Add(Note(source + (hidden > 0 ? $" · 另有 {hidden} 场已隐藏" : "") + (showClass ? " · 个人提醒不变" : "")));
        var actions = new WrapRow();
        if (imported != null && selected.Reference.Count > 0)
            actions.Children.Add(Kit.TextAction(showClass ? "回到我的考试" : "查看班级参考", change));
        actions.Children.Add(Kit.Button(imported == null ? "导入个人考表" : "管理个人考表", PersonalSheet.OpenExams));
        body.Children.Add(actions);
        if (mine) ExamReviews.Append(body, calendar, term, selected.Plan, rows, next => PersonalSheet.Save(selected, next));
        body.Children.Add(Announcement(guide, term, mine && imported?.At != null));
        if (!showClass) _ = RelatedExams.Show(body, selected, calendar, term);
        var extra = selected.Reference.Where(e => !rows.Matched.Contains(e.Id)).ToList();
        if (imported?.At != null && extra.Count > 0)
        {
            var list = new StackPanel { Visibility = Visibility.Collapsed };
            body.Children.Add(Kit.Disclosure($"班级考表里还有 {extra.Count} 场", false, open =>
                list.Visibility = open ? Visibility.Visible : Visibility.Collapsed));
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
