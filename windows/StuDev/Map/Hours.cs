using System.Text.Json;
using StuDev.World;

namespace StuDev.Map;

public enum Open { Unknown, Closed, Closing, Open }
public sealed record HoursNow(Open Open, string Today, string? ClosesAt);

public static class Hours
{
    private static List<string[]> Day(JsonElement week, int day) => week.TryGetProperty(day.ToString(), out var list) ? list.EnumerateArray().Select(w => w.EnumerateArray().Select(t => t.GetString()!).ToArray()).ToList() : [];

    public static HoursNow At(JsonElement? hours, int day, int minute)
    {
        if (hours is not { ValueKind: JsonValueKind.Object } h || !h.TryGetProperty("week", out var week)) return new(Open.Unknown, "", null);
        var todays = Day(week, day);
        var today = todays.Count == 0 ? "今日不开放" : string.Join(" · ", todays.Select(w => string.Join("–", w)));
        List<int> query = [day, minute];
        foreach (var weekday in week.EnumerateObject())
        {
            var number = int.Parse(weekday.Name);
            foreach (var window in weekday.Value.EnumerateArray())
            {
                query.Add(number);
                query.Add(Clock.Minutes(window[0].GetString()!));
                query.Add(Clock.Minutes(window[1].GetString()!));
            }
        }
        var words = query.ToArray();
        if (Core.Hours(words, words.Length) != 1) throw new InvalidDataException("开放时段不完整。");
        var state = (Open)words[0];
        return new(state, today, state == Open.Closed ? null : Clock.Hm(words[1]));
    }
}
