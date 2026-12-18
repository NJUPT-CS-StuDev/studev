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
    public static Tap Make(Look look, string name, string note, double nameSize, double noteSize, Action open, bool agenda = false, double labelTop = 0, double labelEnd = 1)
    {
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
        var tile = new EventTile(face, look, agenda ? new CornerRadius(10) : radius, agenda);
        if (labelEnd > labelTop)
        {
            var label = new FittedLabel(title, small, signal: Paint.Brush("brand"));
            // The button is pixel-snapped. Do not round its inset and the centred
            // label again in nested panels: at 225% their independent edges drift.
            var lane = new Lane();
            if (!agenda && look.Stripe == null)
            {
                lane.UseLayoutRounding = false;
                label.UseLayoutRounding = false;
            }
            lane.Put(label, labelTop, labelEnd - labelTop, agenda ? 20 : look.Stripe == null ? 3 : 5, agenda ? 16 : 3);
            face.Children.Add(lane);
            if (labelTop == 0 && labelEnd == 1 && !look.Dashed) tile.Label = label;
        }
        tile.PointerEntered += (_, _) => tile.Opacity = .94; tile.PointerExited += (_, _) => tile.Opacity = 1;
        AutomationProperties.SetName(tile, name);
        tile.Click += (_, _) => open();
        return tile;
    }
}

/// <summary>Only a fully exposed tile can borrow space. A partial overlap keeps the visible edge
/// and the shared conflict action even if its label has to become a marker.</summary>
internal sealed partial class EventTile : Tap
{
    private readonly Grid face;
    private readonly Tiles.Look look;
    private readonly bool agenda;
    public FittedLabel? Label { get; set; }

    public EventTile(Grid face, Tiles.Look look, CornerRadius radius, bool agenda) : base(look.Ground)
    {
        this.face = face;
        this.look = look;
        this.agenda = agenda;
        Content = face;
        CornerRadius = radius;
        BorderBrush = look.Dashed ? Paint.Clear : look.Edge;
        BorderThickness = new Thickness(look.Dashed || agenda ? 0 : 1);
    }

    public void Compact(bool compact)
    {
        if (Label == null || Label.Compact == compact) return;
        Label.Compact = compact;
        Ground(compact ? Paint.Clear : look.Ground, compact ? Paint.Brush("surfaceSunken") : null);
        BorderThickness = new Thickness(compact || agenda ? 0 : 1);
        foreach (var child in face.Children)
            if (child is Border stripe) stripe.Visibility = compact ? Visibility.Collapsed : Visibility.Visible;
    }
}
