using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Timetable;

/** A day uses clock minutes; a week uses fractions of its available height. */
public sealed partial class Lane : Panel
{
    private readonly double span;
    public Lane(double span = 1) => this.span = span;

    private readonly List<(double Top, double Height, double Left, double Right, bool Mark)> places = [];
    public void Put(UIElement child, double top, double height, double left = 2, double right = 2)
    {
        places.Add((top, height, left, right, false));
        Children.Add(child);
    }
    public void Mark(UIElement child, double top)
    {
        places.Add((top, 0, 0, 0, true));
        Children.Add(child);
    }

    // Each free gap has two neighbours. Giving each at most its half keeps the hit targets disjoint,
    // independent of drawing order. Neither the time axis nor the layer order changes.
    private (double Y, double Height, bool Compact) Slot(int i, double scale)
    {
        var p = places[i];
        var y = scale * p.Top;
        var height = scale * p.Height;
        if (Children[i] is not EventTile { Label: not null }) return (y, height, false);
        var target = Paint.Number("space", "xl");
        if (height >= target) return (y, height, false);

        double previous = 0, next = span;
        var end = p.Top + p.Height;
        for (int j = 0; j < places.Count; j++)
        {
            if (i == j) continue;
            var other = places[j];
            var bottom = other.Top + other.Height;
            if (bottom <= p.Top) previous = Math.Max(previous, bottom);
            else if (other.Top >= end) next = Math.Min(next, other.Top);
            else if (!other.Mark) return (y, height, false);
        }
        var before = Math.Max(0, (p.Top - previous) * scale / 2);
        var after = Math.Max(0, (next - end) * scale / 2);
        var extra = Math.Min(target - height, before + after);
        var above = Math.Min(before, Math.Max(extra / 2, extra - after));
        return (y - above, height + extra, true);
    }

    protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size available)
    {
        var width = double.IsFinite(available.Width) ? available.Width : 0;
        var height = double.IsFinite(available.Height) ? available.Height : 0;
        for (int i = 0; i < Children.Count; i++)
        {
            var p = places[i];
            var slot = Slot(i, height / span);
            if (Children[i] is EventTile tile) tile.Compact(slot.Compact);
            Children[i].Measure(p.Mark ? new(width, double.PositiveInfinity)
                : new(Math.Max(0, width - p.Left - p.Right), slot.Height));
        }
        return new(width, height);
    }
    protected override Windows.Foundation.Size ArrangeOverride(Windows.Foundation.Size final)
    {
        for (int i = 0; i < Children.Count; i++)
        {
            var p = places[i];
            var child = Children[i];
            var (y, size, _) = Slot(i, final.Height / span);
            var height = p.Mark ? child.DesiredSize.Height : Math.Max(1, size);
            child.Arrange(new(p.Left, p.Mark ? y - height / 2 : y, Math.Max(0, final.Width - p.Left - p.Right), height));
        }
        return final;
    }
}
