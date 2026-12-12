namespace StuDev.Map;

internal readonly record struct LabelBox(double Left, double Top, double Right, double Bottom)
{
    internal bool Intersects(LabelBox other) => Left < other.Right && other.Left < Right
        && Top < other.Bottom && other.Top < Bottom;
}

/** Campus overview teaching pins use model identity and a stable reservation, not the room-day data. */
internal static class LabelPlacement
{
    private static readonly (int X, int Y)[] Nearby =
        [(0, 0), (0, -1), (0, 1), (1, 0), (-1, 0), (1, -1), (-1, -1), (1, 1), (-1, 1)];

    internal static bool IsTeachingPin(int priority, bool floorOpen, double zoom, double pitch)
        => priority == 0 && !floorOpen && zoom < 17.4 && pitch < 75;

    internal static bool KeepsAnchor(bool teachingPin, bool depthVisible) => teachingPin || depthVisible;

    internal static (double Left, double Top, LabelBox Box)? Find(
        double x, double y, double w, double h, double width, double height,
        IReadOnlyList<LabelBox> taken, bool teachingPin, Func<LabelBox, bool, bool>? owns = null)
    {
        if (!double.IsFinite(x + y + w + h) || w <= 0 || h <= 0
            || x < (teachingPin ? 0 : -40) || x > width + (teachingPin ? 0 : 40)
            || y < 0 || y > height) return null;
        foreach (var (dx, dy) in Nearby)
        {
            var px = x + dx * (w + 8);
            var py = y + dy * (h + 8);
            var left = px - w / 2;
            var top = py - h / 2 - 2;
            var box = new LabelBox(left - 4, top - 4, left + w + 4, top + h + 4);
            if ((!teachingPin || (box.Left >= 0 && box.Top >= 0 && box.Right <= width && box.Bottom <= height))
                && !taken.Any(box.Intersects)
                && (owns is null || owns(new LabelBox(left, top, left + w, top + h), dx != 0 || dy != 0)))
                return (left, top, box);
            if (!teachingPin) break;
        }
        return null;
    }
}


/** Same-frame CPU entity picking, bounded so dense views cannot stall presentation. */
internal sealed class LabelOwnership(Func<double, double, string?> pick, int budget = 64)
{
    private int remaining = budget;
    private static readonly (double U, double V)[] CardSamples =
        [(.5, .5), (.02, .02), (.5, .02), (.98, .02), (.02, .5), (.98, .5), (.02, .98), (.5, .98), (.98, .98)];

    internal bool Accepts(string building, LabelBox card, bool moved)
    {
        for (var i = 0; i < CardSamples.Length; i++)
        {
            if (remaining <= 0) return false;
            remaining--;
            var (u, v) = CardSamples[i];
            var hit = pick(card.Left + (card.Right - card.Left) * u, card.Top + (card.Bottom - card.Top) * v);
            // The centre must always belong to this building. An unshifted card may overhang
            // empty ground; a relocated card must fit within the building's visible projection.
            if (hit != building && (i == 0 || moved || hit is not null)) return false;
        }
        return true;
    }
}
