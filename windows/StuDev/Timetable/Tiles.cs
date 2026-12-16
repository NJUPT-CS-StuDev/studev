// One event drawn as a tile, the same tile as the web's .t: its course's tone with a hairline of the tone's border,
// the name above and where below; a lab with its edge, an exam in amber, a task on the paper with a brand edge,
// what is over faded into the paper, a lesson off this week dashed.
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Documents;
using TextDecorations = Windows.UI.Text.TextDecorations;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

public static class Tiles
{
    public sealed record Look(Brush Ground, Brush Edge, Brush Words, Brush? Stripe = null, bool Dashed = false, bool Struck = false);

    public static Look LookOf(LineEvent e, int? tone, bool past)
    {
        if (e.Kind == "exam") return new(Paint.Brush("exam"), Paint.Brush("exam"), Paint.Brush("onExam"));
        if (e.Kind == "task")
            return e.Task?.Done is not null ? new(Paint.Brush("paper"), Paint.Brush("line"), Paint.Brush("faint"), Paint.Brush("line"), Struck: true)
                : new(Paint.Brush("paper"), Paint.Mix("task.edge", dark => Paint.Blend(Paint.Of("brand", dark), Paint.Of("line", dark), .45)), Paint.Brush("ink"), Paint.Brush("brand"));
        if (e.Kind == "run") return new(Paint.Brush("paper"), Paint.Brush("line"), Paint.Brush("muted"));
        Look look = tone is { } t
            ? past ? new(CampusStyle.ToneFaded(t, "bg", .75), CampusStyle.ToneFaded(t, "border", .65), CampusStyle.Tone(t, "fg"))
                   : new(CampusStyle.Tone(t, "bg"), CampusStyle.Tone(t, "border"), CampusStyle.Tone(t, "fg"))
            : past ? new(Paint.Faded("surfaceSunken", .75), Paint.Faded("line", .65), Paint.Brush("ink")) : new(Paint.Brush("surfaceSunken"), Paint.Brush("line"), Paint.Brush("ink"));
        return e.Kind == "lab" ? look with { Stripe = look.Edge } : look;
    }

    /** A tile; as an agenda (the day view) it reads left-aligned on its course's tint with the course's bar at its edge, as the web's day does. */
    public static Tap Make(Look look, string name, string note, double nameSize, double noteSize, Action open, string? time = null, double labelTop = 0, double labelEnd = 1)
    {
        var agenda = time != null;
        var radius = new CornerRadius(Paint.Number("radius", "tile"));
        var face = new Grid();
        if (look.Dashed)
            face.Children.Add(new Rectangle { RadiusX = radius.TopLeft, RadiusY = radius.TopLeft, Stroke = look.Edge, StrokeThickness = 1, StrokeDashArray = [4, 3] });
        if (look.Stripe is not null || agenda)
            face.Children.Add(new Border { Width = agenda ? 4 : 3, HorizontalAlignment = HorizontalAlignment.Left, Background = look.Stripe ?? look.Words, Opacity = look.Stripe is null ? .6 : 1, CornerRadius = new CornerRadius(radius.TopLeft, 0, 0, radius.BottomLeft) });
        var title = new TextBlock
        {
            Text = name, FontSize = nameSize, FontWeight = FontWeights.SemiBold, Foreground = look.Words, TextWrapping = TextWrapping.WrapWholeWords, TextAlignment = agenda ? TextAlignment.Left : TextAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis, MaxLines = 3, LineHeight = nameSize * 1.3,
            TextDecorations = look.Struck ? TextDecorations.Strikethrough : TextDecorations.None,
        };
        TextBlock? small = null;
        if (note.Length > 0)
        {
            small = new TextBlock { Text = note, FontSize = noteSize, Foreground = look.Words, FontWeight = FontWeights.Normal, Margin = new Thickness(0, agenda ? 2 : 0, 0, 0), TextAlignment = agenda ? TextAlignment.Left : TextAlignment.Center, TextWrapping = TextWrapping.Wrap, MaxLines = 2, TextTrimming = TextTrimming.CharacterEllipsis };
            Typography.SetNumeralAlignment(small, FontNumeralAlignment.Tabular);
        }
        if (time != null && small != null && labelEnd > labelTop)
        {
            var label = new Lane();
            label.Put(new DayLabel(title, small, time), labelTop, labelEnd - labelTop, 20, 16);
            face.Children.Add(label);
        }
        else if (labelEnd > labelTop)
        {
            var label = new Lane();
            label.Put(new WeekLabel(title, small), labelTop, labelEnd - labelTop, look.Stripe is null ? 3 : 5, 3);
            face.Children.Add(label);
        }
        var tap = new Tap(look.Ground, null) { Content = face, CornerRadius = agenda ? new CornerRadius(10) : radius, BorderBrush = look.Dashed ? Paint.Clear : look.Edge, BorderThickness = new Thickness(look.Dashed || agenda ? 0 : 1) };
        tap.PointerEntered += (_, _) => tap.Opacity = .94; tap.PointerExited += (_, _) => tap.Opacity = 1;
        AutomationProperties.SetName(tap, name);
        tap.Click += (_, _) => open();
        return tap;
    }
}

/** The minute grid is fixed. If the full label doesn't fit, keep a line each for the title and time. */
internal sealed partial class DayLabel : Panel
{
    private readonly StackPanel full = new() { VerticalAlignment = VerticalAlignment.Center };
    private readonly Viewbox compact;
    private readonly TextBlock name;
    private bool fits;

    public DayLabel(TextBlock title, TextBlock note, string time)
    {
        full.Children.Add(title);
        full.Children.Add(note);
        name = new TextBlock { Text = title.Text, FontSize = title.FontSize, FontWeight = title.FontWeight, Foreground = title.Foreground,
            TextDecorations = title.TextDecorations, TextTrimming = TextTrimming.CharacterEllipsis };
        var range = new TextBlock { Text = time, FontSize = note.FontSize, Foreground = note.Foreground };
        Typography.SetNumeralAlignment(range, FontNumeralAlignment.Tabular);
        compact = new Viewbox { Child = Kit.Column(2, name, range), StretchDirection = StretchDirection.DownOnly, HorizontalAlignment = HorizontalAlignment.Left };
        Children.Add(full);
        Children.Add(compact);
    }

    protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size available)
    {
        full.Measure(new(available.Width, double.PositiveInfinity));
        fits = full.DesiredSize.Height <= available.Height;
        if (!fits)
        {
            compact.Measure(new(double.PositiveInfinity, double.PositiveInfinity));
            // Use the entire width even when a short uncovered interval scales the two lines down.
            name.MaxWidth = available.Width * Math.Max(1, compact.DesiredSize.Height / Math.Max(1, available.Height));
            compact.Measure(available);
        }
        return available;
    }

    protected override Windows.Foundation.Size ArrangeOverride(Windows.Foundation.Size final)
    {
        var slot = new Windows.Foundation.Rect(0, 0, final.Width, final.Height);
        full.Arrange(fits ? slot : default);
        compact.Arrange(fits ? default : slot);
        return final;
    }
}

/** The course or period number has priority. Keep its room or time only when it fits. */
internal sealed partial class WeekLabel : Panel
{
    private readonly bool inline;
    public WeekLabel(TextBlock name, TextBlock? note, bool inline = false)
    {
        this.inline = inline;
        Children.Add(name);
        if (note is not null) Children.Add(note);
    }

    protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size available)
    {
        foreach (TextBlock word in Children)
            word.Measure(new(word.TextWrapping == TextWrapping.NoWrap ? double.PositiveInfinity : available.Width, double.PositiveInfinity));
        return new(available.Width, Math.Min(available.Height, Children.Sum(child => child.DesiredSize.Height)));
    }

    protected override Windows.Foundation.Size ArrangeOverride(Windows.Foundation.Size final)
    {
        var name = Children[0];
        var note = Children.Count > 1 ? Children[1] : null;
        if (inline && note is not null && name.DesiredSize.Width + 6 + note.DesiredSize.Width <= final.Width)
        {
            var x = (final.Width - name.DesiredSize.Width - 6 - note.DesiredSize.Width) / 2;
            name.Arrange(new(x, 0, name.DesiredSize.Width, final.Height));
            note.Arrange(new(x + name.DesiredSize.Width + 6, 0, note.DesiredSize.Width, final.Height));
            return final;
        }
        var a = name.DesiredSize.Height;
        var b = note?.DesiredSize.Height ?? 0;
        if (a + b > final.Height || note?.DesiredSize.Width > final.Width) b = 0;
        var y = Math.Max(0, (final.Height - a - b) / 2);
        name.Arrange(new(0, y, final.Width, Math.Min(a, final.Height)));
        note?.Arrange(new(0, y + a, b == 0 ? 0 : final.Width, b));
        return final;
    }
}
