// The week: a column per day, the periods down the side, everything on at its own time, back to front so what is
// behind shows beside what is in front. web/campus/timetable/views/WeekView.tsx, drawn natively.
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

public static class WeekView
{
    /** How far each thing behind shows beside the one in front of it. */
    private const double Edge = 5;

    private static string Note(LineEvent e, bool wide) => e.Lab is { } lab
        ? $"{(wide ? "实验 · " : "")}{(lab.Room is not null ? Names.RoomShort(lab.Room) : Names.CompactPlace(lab.Short))}"
        : e.Room is not null ? (wide ? Names.Room(e.Room) : Names.RoomShort(e.Room)) : "";

    public static FrameworkElement Make(CampusLine line, DateOnly day, Moment now, bool wide, Action<LineEvent> open, Action<PersonalTask> openTask, CampusLine attending, List<TeachingMeeting> preview, Action<DateOnly> onDay, Action? onLayers, bool unconfigured)
    {
        var monday = Clock.WeekStart(day);
        var days = Enumerable.Range(0, 7).Select(i => monday.AddDays(i)).ToList();
        var week = line.WeekOf(monday);
        var events = days.Select(line.On).ToList();
        var dues = days.Select(line.DueOn).ToList();
        var tones = CourseTones.Of(line);
        var hints = week is { } w ? line.OffWeek(w) : [];
        var ghosts = preview.Where(m => week is { } current && m.Weeks.Contains(current)).ToList();
        int used = 0;
        for (var i = 0; i < 7; i++)
            if (days[i] == day || days[i] == now.Date || events[i].Count > 0 || dues[i].Count > 0 || hints.Any(h => h.Weekday == i + 1) || ghosts.Any(m => m.Weekday == i + 1)) used |= 1 << i;
        var clock = line.Periods.ToDictionary(p => p.Period, p => (Start: Clock.Minutes(p.Start), End: Clock.Minutes(p.End)));
        var (columns, from, until) = WeekAxis.Frame(events.SelectMany(e => e), used, wide);
        var time = new WeekAxis(line.Periods);
        double Y(int minutes) => time[minutes];
        var thisWeek = days.Contains(now.Date);
        var axis = wide ? 68 : 40;

        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto, MinWidth = axis });
        for (var i = 0; i < columns; i++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var anyDue = dues.Take(columns).Any(d => d.Count > 0);
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto, MinHeight = anyDue ? 36 : 60 });
        if (anyDue) grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto, MinHeight = 24 });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var bodyRow = anyDue ? 2 : 1;

        void Place(FrameworkElement element, int row, int column) { Grid.SetRow(element, row); Grid.SetColumn(element, column); grid.Children.Add(element); }
        var corner = new Border { BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 1, 1) };
        var controls = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(3, 0, 3, 0) };
        if (onLayers is not null)
            controls.Children.Add(Kit.LineIcon(PersonalMenu.Find("schedule", "layers").Icon));
        if (thisWeek && now.Min >= from && now.Min <= until)
            controls.Children.Add(new TextBlock { Text = Clock.Hm(now.Min), FontSize = 10, FontWeight = FontWeights.SemiBold, Foreground = Paint.Brush("now"), HorizontalAlignment = HorizontalAlignment.Center });
        if (onLayers is null) corner.Child = controls;
        else
        {
            var layers = new Tap(null, Paint.Brush("surfaceSunken")) { Content = controls,
                HorizontalContentAlignment = HorizontalAlignment.Center, VerticalContentAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(layers, Copy.Layer("title"));
            layers.Click += (_, _) => onLayers();
            corner.Child = layers;
        }
        Place(corner, 0, 0);

        for (var i = 0; i < columns; i++)
        {
            var date = days[i];
            var today = date == now.Date;
            var head = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Orientation = wide ? Orientation.Horizontal : Orientation.Vertical, Spacing = wide ? 7 : 0 };
            var name = Kit.Text(Clock.Weekdays[i + 1], Role.Label, today ? "brand" : "ink", bold: true); name.FontSize = 13; name.HorizontalAlignment = HorizontalAlignment.Center;
            var sub = Kit.Text(line.Holidays.GetValueOrDefault(date) ?? $"{date.Month}/{date.Day}", Role.Caption, line.Holidays.ContainsKey(date) ? "holiday" : today ? "brand" : "muted");
            sub.FontSize = 11.5; sub.HorizontalAlignment = HorizontalAlignment.Center;
            name.VerticalAlignment = sub.VerticalAlignment = VerticalAlignment.Center;
            head.Children.Add(name); head.Children.Add(sub);
            var dateButton = new Tap(null, Paint.Brush("surfaceSunken")) { Content = head };
            AutomationProperties.SetName(dateButton, $"{Clock.Text(date)} {name.Text}，查看当天");
            dateButton.Click += (_, _) => onDay(date);
            // The weekend a shade apart, as calendars set it.
            Place(new Border { Child = dateButton, Background = i >= 5 ? Paint.Faded("surfaceSunken", .55) : null, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) }, 0, i + 1);
        }

        if (anyDue)
        {
            var key = Kit.Text("截止", Role.Caption, "muted"); key.FontSize = 11; key.HorizontalAlignment = HorizontalAlignment.Center; key.VerticalAlignment = VerticalAlignment.Center;
            Place(new Border { Child = key, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 1, 1) }, 1, 0);
            for (var i = 0; i < columns; i++)
            {
                var list = new Grid { Padding = new Thickness(2, 0, 2, 2) };
                if (dues[i].FirstOrDefault() is { } task)
                {
                    var date = days[i];
                    var words = Kit.Text((task.Done is null ? "" : "✓ ") + task.Title, Role.Caption, task.Done is null ? "ink" : "muted");
                    words.FontSize = 11; words.VerticalAlignment = VerticalAlignment.Center; words.TextTrimming = TextTrimming.CharacterEllipsis;
                    var chip = new Tap(Paint.Faded("brand", .09), Paint.Faded("brand", .16)) { Content = words, Padding = new Thickness(4, 1, 4, 1), CornerRadius = new CornerRadius(4) };
                    AutomationProperties.SetName(chip, task.Title);
                    chip.Click += (_, _) => openTask(task);
                    if (wide || dues[i].Count == 1) list.Children.Add(chip);
                    if (dues[i].Count > 1)
                    {
                        if (wide) list.ColumnDefinitions.Add(new ColumnDefinition());
                        list.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                        var more = new Tap { Content = Kit.Text(wide ? $"+{dues[i].Count - 1}" : $"{dues[i].Count} 项", Role.Caption, "brand"), Padding = new Thickness(4, 0, 4, 0) };
                        more.Click += (_, _) => onDay(date);
                        AutomationProperties.SetName(more, $"查看当天 {dues[i].Count} 项待办到期");
                        if (wide) Grid.SetColumn(more, 1);
                        list.Children.Add(more);
                    }
                }
                Place(new Border { Child = list, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1) }, 1, i + 1);
            }
        }

        // The periods down the side: the number, and its hours small beside it.
        var side = new Lane();
        foreach (var period in line.Periods)
        {
            var (start, end) = clock[period.Period];
            var number = Kit.Text(period.Period.ToString(), Role.Label, wide ? "ink" : "muted", bold: true); number.FontSize = wide ? 13 : 11; number.VerticalAlignment = VerticalAlignment.Center; number.HorizontalAlignment = HorizontalAlignment.Center;
            // Each period must fit at least its number. All columns follow the same clock,
            // so the tightest fraction sets the minimum height of the entire timetable.
            number.Measure(new(double.PositiveInfinity, double.PositiveInfinity));
            var row = grid.RowDefinitions[bodyRow];
            row.MinHeight = Math.Max(row.MinHeight, Math.Ceiling((number.DesiredSize.Height + 1) / (Y(end) - Y(start))));
            var hours = new TextBlock { Text = period.Start, FontSize = 10, Foreground = Paint.Brush("muted"), TextAlignment = TextAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Typography.SetNumeralAlignment(hours, FontNumeralAlignment.Tabular);
            var cell = new FittedLabel(number, hours, inline: wide);
            AutomationProperties.SetName(cell, $"第 {period.Period} 节，{period.Start}–{period.End}");
            ToolTipService.SetToolTip(cell, $"{period.Start}–{period.End}");
            side.Put(cell, Y(start), Y(end) - Y(start), 0, 0);
        }
        Place(new Border { Child = side, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 1, 0) }, bodyRow, 0);

        for (var i = 0; i < columns; i++)
        {
            var date = days[i];
            var lane = new Lane();
            if (line.Holidays.ContainsKey(date)) lane.Background = Hatch();
            else if (i >= 5) lane.Background = Paint.Faded("surfaceSunken", .55);
            foreach (var period in line.Periods) lane.Mark(new Rectangle { Height = 1, Fill = Paint.Brush("line"), Opacity = .65 }, Y(clock[period.Period].Start));
            var today = events[i];
            bool Past(int end) => date < now.Date || (date == now.Date && end <= now.Min);
            // A lesson off this week keeps its place, dashed, only where nothing is on that week.
            if (!line.Holidays.ContainsKey(date))
                foreach (var hint in hints.Where(h => h.Weekday == i + 1))
                {
                    if (!clock.TryGetValue(hint.Periods[0], out var a) || !clock.TryGetValue(hint.Periods[^1], out var b)) continue;
                    if (today.Any(e => e.Start < b.End && a.Start < e.End)) continue;
                    var around = line.Around(hint.Id, monday);
                    var tone = around is null ? null : CourseTones.ToneOf(around, tones, line.CourseMeetings);
                    var look = new Tiles.Look(tone is { } t ? CampusStyle.ToneFaded(t, "bg", .4) : Paint.Faded("surfaceSunken", .5), tone is { } t2 ? CampusStyle.ToneFaded(t2, "border", .6) : Paint.Brush("line"),
                        tone is { } t3 ? CampusStyle.ToneFaded(t3, "fg", .55) : Paint.Brush("faint"), Dashed: true);
                    var label = wide ? Names.Course(hint.Course.Name) : line.Short(hint.Course.Name);
                    var tile = Tiles.Make(look, around is not null && around.Name != Names.Course(hint.Course.Name) ? around.Name : label, Lessons.WeeksText(hint.Weeks), wide ? 12.5 : 11, wide ? 11 : 10, () => { if (around is not null) open(around); });
                    lane.Put(tile, Y(a.Start), Y(b.End) - Y(a.Start));
                }
            foreach (var (e, under, labelStart, labelEnd) in CampusLine.Layers(today, line.Order))
            {
                var tone = CourseTones.ToneOf(e, tones, line.CourseMeetings);
                var look = Tiles.LookOf(e, tone, e.Kind != "exam" && Past(e.End));
                var top = Y(e.Start);
                var height = Y(e.End) - top;
                var tile = Tiles.Make(look, wide && e.Name.Length <= 10 ? e.Name : e.Short, Note(e, wide), wide ? 12 : 11, wide ? 11 : 10,
                    () => open(e), labelTop: (Y(labelStart) - top) / height, labelEnd: (Y(labelEnd) - top) / height);
                var description = $"{Clock.Text(date)} {e.Name} {Clock.Hm(e.Start)}–{Clock.Hm(e.End)} {Note(e, true)}";
                AutomationProperties.SetName(tile, description);
                ToolTipService.SetToolTip(tile, description);
                lane.Put(tile, top, height, 2, 2 + under * Edge);
            }
            foreach (var meeting in ghosts.Where(m => m.Weekday == i + 1))
            {
                var start = clock[meeting.Periods[0]].Start;
                var end = clock[meeting.Periods[^1]].End;
                var busy = (line == attending ? today : attending.On(date)).Any(e => e.Meeting?.Id != meeting.Id && e.Start < end && start < e.End);
                var color = busy ? "danger" : "free";
                var label = line.Short(meeting.Course.Name);
                var note = busy ? "时间冲突" : meeting.Room is { } room ? Names.RoomShort(room) : "预览";
                var overlay = new Border {
                    Background = Paint.Faded(color, .12), BorderBrush = Paint.Brush(color), BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(6), IsHitTestVisible = false,
                    Child = Kit.Text(label + "\n" + note, Role.Caption, color, bold: true, wrap: true)
                };
                AutomationProperties.SetName(overlay, $"预览 {label} {note}");
                lane.Put(overlay, Y(start), Y(end) - Y(start), busy ? 18 : 2, 2);
            }
            if (date == now.Date && now.Min >= from && now.Min <= until) lane.Mark(NowLine(today.Any(e => e.Start <= now.Min && now.Min < e.End)), Y(now.Min), overlay: true);
            Place(lane, bodyRow, i + 1);
        }
        if (!anyDue && hints.Count == 0 && ghosts.Count == 0 && events.All(items => items.Count == 0))
        {
            var hidden = line != attending && days.Any(date => attending.On(date).Count > 0 || attending.DueOn(date).Count > 0);
            var empty = new Border { Child = Kit.Text(Copy.Layer(hidden ? "weekHidden" : unconfigured ? "weekStart" : "weekEmpty"), Role.Label, "muted"),
                Background = Paint.Brush("paper"), Padding = new Thickness(12, 6, 12, 6),
                HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Place(empty, bodyRow, 1);
            Grid.SetColumnSpan(empty, columns);
        }
        return new Border { Child = grid, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(Paint.Number("radius", "card")), Background = Paint.Brush("paper") };
    }

    /** Now, across today: a brand line with a dot where it starts. */
    public static FrameworkElement NowLine(bool busy = false)
    {
        var mark = new Grid { Height = 9, IsHitTestVisible = false };
        mark.Children.Add(new Rectangle { Height = 1.5, Opacity = busy ? .38 : 1, Fill = Paint.Brush("now"), VerticalAlignment = VerticalAlignment.Center });
        mark.Children.Add(new Ellipse { Width = 8, Height = 8, Fill = Paint.Brush("now"), HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(-1, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center });
        Canvas.SetZIndex(mark, 10);
        return mark;
    }

    /** A day off, striped as a calendar strikes it. */
    public static Brush Hatch()
    {
        var brush = new LinearGradientBrush { MappingMode = BrushMappingMode.Absolute, StartPoint = new(0, 0), EndPoint = new(5.66, 5.66), SpreadMethod = GradientSpreadMethod.Repeat };
        brush.GradientStops.Add(new GradientStop { Color = Paint.Clear.Color, Offset = 0 });
        brush.GradientStops.Add(new GradientStop { Color = Paint.Clear.Color, Offset = .75 });
        brush.GradientStops.Add(new GradientStop { Color = Paint.Of("surfaceSunken", Paint.Dark), Offset = .75 });
        brush.GradientStops.Add(new GradientStop { Color = Paint.Of("surfaceSunken", Paint.Dark), Offset = 1 });
        return brush;
    }
}
