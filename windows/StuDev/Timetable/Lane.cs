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
    protected override Windows.Foundation.Size MeasureOverride(Windows.Foundation.Size available)
    {
        var width = double.IsFinite(available.Width) ? available.Width : 0;
        var height = double.IsFinite(available.Height) ? available.Height : 0;
        for (int i = 0; i < Children.Count; i++)
        {
            var p = places[i];
            Children[i].Measure(p.Mark ? new(width, double.PositiveInfinity)
                : new(Math.Max(0, width - p.Left - p.Right), height * p.Height / span));
        }
        return new(width, height);
    }
    protected override Windows.Foundation.Size ArrangeOverride(Windows.Foundation.Size final)
    {
        for (int i = 0; i < Children.Count; i++)
        {
            var p = places[i];
            var child = Children[i];
            var y = final.Height * p.Top / span;
            var height = p.Mark ? child.DesiredSize.Height : Math.Max(1, final.Height * p.Height / span);
            child.Arrange(new(p.Left, p.Mark ? y - height / 2 : y, Math.Max(0, final.Width - p.Left - p.Right), height));
        }
        return final;
    }
}
