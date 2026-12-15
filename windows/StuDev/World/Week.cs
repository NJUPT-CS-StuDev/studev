using StuDev.Data;

namespace StuDev.World;

internal sealed class WeekAxis
{
    private readonly int[] minutes = new int[1441];

    public WeekAxis(List<TeachingPeriod> periods)
    {
        minutes[0] = periods.Count;
        for (int i = 0; i < periods.Count; i++) {
            minutes[2*i + 1] = Clock.Minutes(periods[i].Start);
            minutes[2*i + 2] = Clock.Minutes(periods[i].End);
        }
        if (Core.WeekAxis(minutes, minutes.Length) != 1) throw new InvalidDataException("节次时间不完整。");
    }
    public double this[int minute] => (double)minutes[minute] / minutes[^1];

    public static (int Columns, int From, int Until) Frame(IEnumerable<LineEvent> events, int days, bool wide)
    {
        int[] data = [wide ? 1 : 0, days, 1440, 0];
        foreach (var e in events) {
            data[2] = Math.Min(data[2], e.Start);
            data[3] = Math.Max(data[3], e.End);
        }
        if (Core.WeekFrame(data, data.Length) != 1) throw new InvalidDataException("课表时间不完整。");
        return (data[0], data[1], data[2]);
    }
}
