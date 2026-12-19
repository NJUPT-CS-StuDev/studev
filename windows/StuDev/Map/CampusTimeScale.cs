namespace StuDev.Map;

/// <summary>Shared coordinates for drawing and picking, with a hit margin on both sides of the thumb.</summary>
internal readonly record struct CampusTimeScale(double Width)
{
    public const int Start = 7 * 60, End = 22 * 60;
    public bool Ready => double.IsFinite(Width) && Width >= 4;
    private double Inset => Math.Min(8, Width / 4);
    public double X(int minute) => Ready ? Inset + (Width - 2 * Inset) * (Math.Clamp(minute, Start, End) - Start) / (End - Start) : 0;
    public int? Pick(double x)
    {
        if (!Ready || !double.IsFinite(x)) return null;
        var share = Math.Clamp((x - Inset) / (Width - 2 * Inset), 0, 1);
        return 5 * (int)Math.Round((Start + share * (End - Start)) / 5);
    }
}
