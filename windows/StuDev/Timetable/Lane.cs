using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Timetable;

/** A day uses clock minutes; a week uses fractions of its available height. */
public sealed partial class Lane : Panel
{
    private readonly double span;
    public Lane(double span = 1) => this.span = span;

    private enum Kind { Item, Divider, Overlay }
    private readonly List<(double Top, double Height, double Left, double Right, Kind Kind)> places = [];
    public void Put(UIElement child, double top, double height, double left = 2, double right = 2)
    {
        places.Add((top, height, left, right, Kind.Item));
        Children.Add(child);
    }
    public void Mark(UIElement child, double top, bool overlay = false)
    {
        places.Add((top, 0, 0, 0, overlay ? Kind.Overlay : Kind.Divider));
        Children.Add(child);
    }

    // Keep the projected midpoint fixed. Split each gap with its neighbour, even
    // when that neighbour is just a bell. Only the outer edges belong to us alone.
    private (double Y, double Height, bool Compact) Slot(int i, double scale)
    {
        var p = places[i];
        var y = scale * p.Top;
        var height = scale * p.Height;
        if (Children[i] is not EventTile { Label: not null }) return (y, height, false);
        var target = Paint.Number("space", "xl");
        if (height >= target) return (y, height, false);

        var end = p.Top + p.Height;
        var room = Math.Min(p.Top, span - end);
        for (int j = 0; j < places.Count; j++)
        {
            var other = places[j];
            if (i == j || other.Kind == Kind.Overlay) continue;
            var bottom = other.Top + other.Height;
            if (bottom <= p.Top) room = Math.Min(room, (p.Top - bottom) / 2);
            else if (other.Top >= end) room = Math.Min(room, (other.Top - end) / 2);
            else if (other.Kind == Kind.Item) return (y, height, false);
        }
        var inset = Math.Min((target - height) / 2, Math.Max(0, room) * scale);
        return (y - inset, height + 2 * inset, true);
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
            Children[i].Measure(p.Kind != Kind.Item ? new(width, double.PositiveInfinity)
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
            var mark = p.Kind != Kind.Item;
            var height = mark ? child.DesiredSize.Height : Math.Max(1, size);
            child.Arrange(new(p.Left, mark ? y - height / 2 : y, Math.Max(0, final.Width - p.Left - p.Right), height));
        }
        return final;
    }
}
