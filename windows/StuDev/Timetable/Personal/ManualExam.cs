using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable.Personal;

internal static class ManualExam
{
    internal static void Open(string term, Selection selection, int? index = null)
    {
        var plan = selection.Plan;
        var row = index is int i ? plan.Exams?.Added?[i] : null;
        var body = PersonalSheet.Card(Copy.Schedule(row == null ? "addExam" : "editExam"));
        TextBox Field(string label, string? value, string? placeholder = null)
        {
            var box = Kit.Field(value ?? "", placeholder ?? Copy.Schedule("examOptional"), Copy.Schedule(label));
            box.Header = Copy.Schedule(label);
            return box;
        }
        var name = Field("examName", row?.Name, Copy.Schedule("examName"));
        var date = new CalendarDatePicker {
            Header = Copy.Schedule("examDate"), PlaceholderText = "选择日期",
            HorizontalAlignment = HorizontalAlignment.Stretch, FirstDayOfWeek = Windows.Globalization.DayOfWeek.Monday,
            DateFormat = "{year.full}年{month.integer}月{day.integer}日"
        };
        if (row != null) date.Date = new DateTimeOffset(Clock.Parse(row.Current.Date).ToDateTime(TimeOnly.MinValue));
        var start = Field("examStartTime", row?.Current.Start, "09:00");
        var end = Field("examEndTime", row?.Current.End, "11:00");
        var room = Field("examRoom", row?.Current.Location);
        var campus = Field("examCampus", row?.Current.Campus);
        var code = Field("examCode", row?.Code);
        var error = Kit.Text("", Role.Label, "danger", wrap: true);
        body.Children.Add(name);
        body.Children.Add(date);
        body.Children.Add(Pair(start, end));
        body.Children.Add(Pair(campus, room));
        body.Children.Add(code);
        body.Children.Add(error);
        void Change(Seat? value)
        {
            try { PersonalSheet.Save(selection, Reader.Manual(term, plan, index, value)); }
            catch (InvalidDataException e) { error.Text = e.Message; }
        }
        body.Children.Add(Kit.Action(Copy.Schedule("examSave"), () => {
            if (date.Date is not { } picked) { error.Text = "请选择考试日期。"; return; }
            Change(new(code.Text, name.Text, campus.Text, room.Text, Clock.Text(DateOnly.FromDateTime(picked.Date)),
                start.Text.Trim().Replace('：', ':'), end.Text.Trim().Replace('：', ':')));
        }, true));
        if (row != null) body.Children.Add(Kit.TextAction(Copy.Schedule("removeExam"), () =>
            PersonalSheet.Confirm(Copy.Schedule("removeExam") + "？", row.Describe(), () => Change(null)), colour: "danger"));
        App.Window?.Sheet(body, 480);
    }
    private static Grid Pair(TextBox first, TextBox second)
    {
        var pair = new Grid { ColumnSpacing = 12 };
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        pair.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetColumn(second, 1);
        pair.Children.Add(first);
        pair.Children.Add(second);
        return pair;
    }
}
