using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class RelatedExams
{
    internal static string Basis(string method) => Copy.Schedule(method switch
    {
        "name" => "relatedName", "campus" => "relatedCampus", _ => "relatedCode"
    });

    internal static void Confirm(string term, Selection selected, Seat row) =>
        PersonalSheet.Confirm(Copy.Schedule("relatedConfirm"), row.Describe(), () => {
            try { PersonalSheet.Save(selected, Reader.Manual(term, selected.Plan, null, row)); }
            catch (InvalidDataException e) { PersonalSheet.Error(e); }
        });

    internal static async Task Show(StackPanel parent, Selection selected, CalendarFile calendar, string term)
    {
        var campus = Campus.Shared;
        if (selected.Uncut.Count == 0 || campus.Repository is not { } repo || repo.ExamTerm != term) return;
        var result = Kit.Column(8);
        parent.Children.Add(result);
        var all = await new ScheduleReads().Read(ScheduleSource.ExamLinks, repo.AllExams);
        if (all is null || campus.Selected != selected) return;
        var groups = await Task.Run(() => Reader.Related(selected.Uncut, selected.Candidates, all).Suggestions);
        if (groups.Count == 0 || campus.Selected != selected) return;
        var body = Kit.Column(6);
        body.Visibility = Visibility.Collapsed;
        result.Children.Add(Kit.Disclosure($"{Copy.Schedule("relatedTitle")} · {groups.Count} 门", false, open =>
            body.Visibility = open ? Visibility.Visible : Visibility.Collapsed));
        result.Children.Add(body);
        body.Children.Add(Kit.Text(calendar.Guide.Related, Role.Label, "muted", wrap: true));
        foreach (var group in groups)
        {
            var detail = group.Sessions > 1 ? $"{group.Sessions} 个时间" : $"{group.Options.Count} 个考场";
            var options = Kit.Column(6);
            options.Visibility = Visibility.Collapsed;
            var summary = Kit.Column(2, Kit.Text(group.Name, Role.Body, wrap: true),
                Kit.Text($"{Basis(group.Basis)} · {group.Code} · {group.Campus} · {detail}", Role.Label, "muted", wrap: true));
            body.Children.Add(Kit.Disclosure($"{group.Name} · {detail}", false, open =>
            {
                options.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
                if (!open || options.Children.Count != 0) return;
                var note = group.Sessions > 1 ? "relatedMultiple" : group.Options.Count > 1 ? "relatedRooms" : "relatedOne";
                if (calendar.Advice(note) is { } hint) options.Children.Add(Kit.Text(hint, Role.Label, "muted", wrap: true));
                foreach (var row in group.Options)
                    options.Children.Add(Kit.Row(Copy.Schedule("relatedAdd"),
                        Kit.Text($"{row.Date} {row.Start}–{row.End} · {row.Location}", Role.Body, wrap: true), () => Confirm(term, selected, row)));
            }, summary));
            body.Children.Add(options);
        }
    }
}
