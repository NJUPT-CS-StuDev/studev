using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class ExamReviews
{
    private static string Time(string date, string start, string end) => $"{Clock.Parse(date):M月d日} {start}–{end}";
    private static string Label(ExamPlaceTime slot) => Time(slot.Date, slot.Start, slot.End) + " · " + Exams.WrittenPlace(slot.Campus, slot.Location);
    private static TextBlock Note(string text, string ink = "muted") => Kit.Text(text, Role.Label, ink, wrap: true);

    private static void Fold(StackPanel body, string title, Action<StackPanel> expand, bool expanded = false)
    {
        var content = Kit.Column(8);
        void Show(bool open)
        {
            if (open && content.Children.Count == 0) expand(content);
            content.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        }
        Show(expanded);
        body.Children.Add(Kit.Disclosure(title, expanded, Show));
        body.Children.Add(content);
    }

    private static void Options(StackPanel body, CalendarFile calendar, ExamReview check, Action<ExamPlaceTime>? choose)
    {
        if (check.Count == 0 || (check.Count == 1 && check.SameRoom != null)) return;
        Fold(body, $"{Copy.Schedule("reviewOptions")} · {check.Sessions.Count} 个时段，{check.Count} 个考场", list =>
        {
            if (choose != null && calendar.Advice("reviewPick") is { } hint) list.Children.Add(Note(hint));
            foreach (var session in check.Sessions)
            {
                list.Children.Add(Kit.Text(Time(session.Date, session.Start, session.End), Role.Label, bold: true, wrap: true));
                foreach (var site in session.Sites)
                    Fold(list, $"{site.Campus} · {site.Rooms.Count} 个考场", section =>
                    {
                        var rooms = new WrapRow();
                        foreach (var room in site.Rooms)
                            rooms.Children.Add(choose == null ? Note(room, "ink") : Kit.Button(room, () => choose(new(session.Date, session.Start, session.End, site.Campus, room))));
                        section.Children.Add(rooms);
                    }, session.Sites.Count == 1 && site.Rooms.Count <= 8);
            }
        });
    }

    internal static void Append(StackPanel body, CalendarFile calendar, string term, Plan plan, Projection rows, Action<Plan> save)
    {
        if (rows.Unavailable) body.Children.Add(Note(Copy.Schedule("unavailable")));
        if (plan.Exams == null) return;
        var entries = plan.Exams.Seats.Zip(rows.Exams).ToList();

        // Keep the preview alive until the user confirms import. Opening a new sheet would discard it.
        void Choose(StackPanel view, Exam exam, ExamPlaceTime slot, bool undo = false)
        {
            var holder = (StackPanel)view.Parent;
            var prompt = Kit.Column(8, Kit.Text(exam.Course.Name, Role.Body, bold: true, wrap: true),
                Note(Copy.Schedule(undo ? "reviewUndoAsk" : "reviewApply")), Note(Label(slot), "ink"));
            void Back()
            {
                holder.Children.Remove(prompt);
                view.Visibility = Visibility.Visible;
            }
            void Apply()
            {
                try { save(Reader.Review(term, plan, exam, undo ? null : slot)); }
                catch (InvalidDataException ex) { Back(); view.Children.Add(Note(ex.Message, "danger")); }
            }
            prompt.Children.Add(Kit.Line(16, Kit.TextAction("取消", Back), Kit.Action("确认", Apply, true)));
            view.Visibility = Visibility.Collapsed;
            holder.Children.Add(prompt);
        }

        foreach (var (seat, exam) in entries)
        {
            if ((exam.Review ?? exam.Revisit) is not { } check) continue;
            var view = Kit.Column(7,
                Kit.Text(exam.Course.Name, Role.Body, bold: true, wrap: true), Note(Copy.Schedule(check.Reason)),
                Note(Copy.Schedule("reviewCurrent")), Note(Label(seat.Current), "ink"));
            if (exam.Skipped) view.Children.Insert(1, Note(Copy.Schedule("reviewSkipped"), "ink"));
            if (check.SameRoom is { } same)
            {
                view.Children.Add(Note(Copy.Schedule("reviewProposed")));
                view.Children.Add(Kit.Text(Label(same), Role.Body, "brand", bold: true, wrap: true));
            }
            if ((check.Sessions.Count > 1 ? calendar.Advice("reviewMany") : calendar.Guide.Review) is { } advice) view.Children.Add(Note(advice));
            view.Children.Add(ExamNotice.Link(calendar.Guide.Registrar));
            var actions = new WrapRow();
            if (exam.Skipped)
            {
                void Answer(bool attending)
                {
                    try { save(Reader.Attend(plan, [exam], attending)); }
                    catch (InvalidDataException ex) { view.Children.Add(Note(ex.Message, "danger")); }
                }
                actions.Children.Add(Kit.Button(Copy.Schedule("reviewRestore"), () => Answer(true)));
                actions.Children.Add(Kit.Button(Copy.Schedule("reviewDecline"), () => Answer(false)));
            }
            else
            {
                if (check.SameRoom is { } exact)
                    actions.Children.Add(Kit.Action(Copy.Schedule("reviewChoose"), () => Choose(view, exam, exact), true));
                actions.Children.Add(Kit.Button(Copy.Schedule("reviewKeep"), () => Choose(view, exam, seat.Current)));
            }
            view.Children.Add(actions);
            Options(view, calendar, check, exam.Skipped ? null : slot => Choose(view, exam, slot));
            body.Children.Add(new Border {
                Child = Kit.Column(0, view), Background = Paint.Brush("surface"), Padding = new Thickness(14),
                CornerRadius = new CornerRadius(Paint.Number("radius","card"))
            });
        }
        var done = entries.Where(pair => pair.First.Confirmation != null).ToList();
        if (done.Count == 0) return;
        Fold(body, $"{Copy.Schedule("reviewSaved")} · {done.Count} 场", list =>
        {
            foreach (var (seat, exam) in done)
            {
                var choice = seat.Confirmation!;
                var view = Kit.Column(5, Kit.Text(seat.Name, Role.Body, bold: true, wrap: true),
                    Note(Label(choice.Slot), "ink"), Note(PersonalSheet.When(choice.At) + " 核对" + (exam.Review == null && exam.Revisit == null ? "" : " · 安排有变")));
                view.Children.Add(Kit.TextAction(Copy.Schedule("reviewUndo"), () => Choose(view, exam, seat.Original, true)));
                list.Children.Add(Kit.Column(0, view));
            }
        });
    }
}
