using StuDev.Data;

namespace StuDev.World;

internal sealed class Mornings
{
    private static readonly int Epoch = new DateOnly(1970, 1, 1).DayNumber;
    private readonly int[] words;
    private readonly DateOnly first;

    public Mornings(CampusLine line, MorningRun rule, Moment? now = null, bool plan = false)
    {
        first = Clock.Parse(rule.Start);
        int count = Clock.Parse(rule.End).DayNumber - first.DayNumber + 1;
        if (count is < 1 or > 366) throw new InvalidDataException("早锻炼日期有误。");
        var chosen = line.RunDays.ToHashSet();
        words = new int[count + 7];
        int[] header = [first.DayNumber - Epoch, Clock.Minutes(rule.Time[0]), Clock.Minutes(rule.Time[1]),
            (now?.Date ?? first).DayNumber - Epoch, now?.Min ?? 0, rule.Required, line.RunAdjust];
        header.CopyTo(words, 0);
        for (int i = 0; i < count; i++)
        {
            var day = first.AddDays(i);
            bool early = plan && line.On(day).Any(e => e.Kind is "class" or "lab" && e.Start <= 480);
            words[7 + i] = (chosen.Contains(Clock.Text(day)) ? 1 : 0) | (line.Holidays.ContainsKey(day) ? 2 : 0) | (early ? 4 : 0);
        }
        if (Core.Mornings(words, words.Length) != 1) throw new InvalidDataException("早锻炼计划有误。");
    }

    private IEnumerable<DateOnly> Dates(int flag) => Enumerable.Range(0, words.Length - 7).Where(i => (words[7 + i] & flag) != 0).Select(i => first.AddDays(i));
    public List<DateOnly> Available => Dates(8).ToList();
    public List<string> Proposal => Dates(32).Select(Clock.Text).ToList();
    public (int Done, int Planned, int Count, int Need) Tally => (words[0], words[1], words[2], words[3]);
}
