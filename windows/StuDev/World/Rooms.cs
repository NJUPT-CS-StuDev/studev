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
    private sealed class Row(int offset, List<RoomOccupant> uses)
    {
        private int minute;
        private RoomState? state;
        public RoomState Read(int[] words)
        {
            if (state != null && minute == words[0]) return state;
            var occupants = state?.Occupants ?? uses.Select((use, i) =>
                new RoomUse(use, words[offset + 4 + i * 2], words[offset + 5 + i * 2])).ToList();
            string tier = Tiers[words[offset]];
            int current = words[offset + 3];
            minute = words[0];
            return state = new(tier, tier == "busy", words[offset + 1], words[offset + 2],
                occupants, current < 0 ? null : occupants[current]);
        }
    }

    private sealed record Index(RoomDay? Day, int[] Input, Dictionary<string, Row> Rows)
    {
        private int[] result = [];
        public RoomState At(string id, int minute)
        {
            if (result.Length == 0 || result[0] != minute)
            {
                int[] words = (int[])Input.Clone();
                words[0] = minute;
                if (Core.Rooms(words, words.Length) != 1) throw new InvalidDataException("教室节次数据不完整。");
                result = words;
            }
            return (Rows.GetValueOrDefault(id) ?? Rows[""]).Read(result);
        }
    }

    private Index? index;
    public static bool Classroom(Room room) => Describe(room.Id, room.Listed == true, string.Join('\0', room.Kinds))[1] == 1;
    public static int Link(string? id) => string.IsNullOrEmpty(id) ? 0 : Describe(id, false, "")[0];

    private static int[] Describe(string id, bool listed, string kinds)
    {
        var text = id + kinds;
        var words = new int[text.Length + 2];
        words[0] = listed ? 1 : 0;
        words[1] = id.Length;
        for (int i = 0; i < text.Length; i++) words[i + 2] = text[i];
        if (Core.RoomInfo(words, words.Length) != 1) throw new InvalidDataException("地点信息不完整。");
        return words;
    }
    public RoomState At(RoomDay? day, string id, int minute)
    {
        lock (gate)
        {
            if (index == null || !ReferenceEquals(day, index.Day)) index = Prepare(day);
            return index.At(id, minute);
        }
    }
    private Index Prepare(RoomDay? day)
    {
        Dictionary<string, int> free = [];
        foreach (var (period, ids) in day?.Free ?? [])
            foreach (var room in ids) free[room] = free.GetValueOrDefault(room) | 1 << int.Parse(period);
        var idsToRead = new HashSet<string>(free.Keys) { "" };
        if (day != null) idsToRead.UnionWith(day.Occupied.Keys);
        var rows = idsToRead.ToDictionary(id => id, id => day?.Occupied.GetValueOrDefault(id)?.OrderBy(o => o.Periods[0]).ToList() ?? []);
        var words = new int[2 + bell.Length + rows.Count * 6 + rows.Values.Sum(row => row.Count) * 2];
        Dictionary<string, Row> table = [];
        words[1] = bell.Length / 3;
        bell.CopyTo(words, 2);
        var pos = 2 + bell.Length;
        foreach (var (id, uses) in rows)
        {
            words[pos++] = day == null ? -2 : day.Free == null ? -1 : free.GetValueOrDefault(id);
            words[pos++] = uses.Count;
            table[id] = new(pos, uses);
            pos += 4;
            foreach (var use in uses) { words[pos++] = use.Periods[0]; words[pos++] = use.Periods[^1]; }
        }
        return new(day, words, table);
    }
}
