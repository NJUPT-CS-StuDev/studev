using StuDev.Data;

namespace StuDev.World;

public sealed record RoomUse(RoomOccupant Occupant, int Start, int End);
public sealed record RoomState(string Tier, bool Busy, int Until, int Minutes, List<RoomUse> Occupants, RoomUse? Current);

/** Missing room facts mean unknown; an empty, published occupancy list means free. */
public sealed class Rooms(List<TeachingPeriod> periods)
{
    private readonly int[] bell = periods.SelectMany(p => new[] { p.Period, Clock.Minutes(p.Start), Clock.Minutes(p.End) }).ToArray();
    private static readonly string[] Tiers = ["other", "long", "mid", "short", "busy"];
    private readonly object gate = new();
    private RoomDay? cached;
    private int at = -1;
    private Dictionary<string, RoomState> states = [];
    public static bool Classroom(Room room) => room.Listed == true && room.Kinds.Any(kind => new[] { "多媒体", "非多媒体", "翻转课堂" }.Any(kind.Contains));
    public RoomState At(RoomDay? day, string id, int minute)
    {
        lock (gate)
        {
            if (cached != day || at != minute || states.Count == 0)
            {
                states = Prepare(day, minute);
                cached = day;
                at = minute;
            }
            return states.GetValueOrDefault(id) ?? states[""];
        }
    }
    private Dictionary<string, RoomState> Prepare(RoomDay? day, int minute)
    {
        Dictionary<string, int> free = [];
        foreach (var (period, ids) in day?.Free ?? [])
            foreach (var room in ids) free[room] = free.GetValueOrDefault(room) | 1 << int.Parse(period);
        var idsToRead = new HashSet<string>(free.Keys) { "" };
        if (day != null) idsToRead.UnionWith(day.Occupied.Keys);
        var rows = idsToRead.ToDictionary(id => id, id => day?.Occupied.GetValueOrDefault(id)?.OrderBy(o => o.Periods[0]).ToList() ?? []);
        var words = new int[2 + bell.Length + rows.Count * 6 + rows.Values.Sum(row => row.Count) * 2];
        words[0] = minute;
        words[1] = bell.Length / 3;
        bell.CopyTo(words, 2);
        var pos = 2 + bell.Length;
        foreach (var (id, uses) in rows)
        {
            words[pos++] = day == null ? -2 : day.Free == null ? -1 : free.GetValueOrDefault(id);
            words[pos++] = uses.Count;
            pos += 4;
            foreach (var use in uses) { words[pos++] = use.Periods[0]; words[pos++] = use.Periods[^1]; }
        }
        if (Core.Rooms(words, words.Length) != 1) throw new InvalidDataException("教室节次数据不完整。");
        pos = 2 + bell.Length;
        Dictionary<string, RoomState> result = [];
        foreach (var (id, uses) in rows)
        {
            pos += 2;
            var tier = Tiers[words[pos++]];
            var until = words[pos++];
            var duration = words[pos++];
            var index = words[pos++];
            List<RoomUse> occupants = [];
            foreach (var use in uses) occupants.Add(new(use, words[pos++], words[pos++]));
            result[id] = new(tier, tier == "busy", until, duration, occupants, index < 0 ? null : occupants[index]);
        }
        return result;
    }
}
