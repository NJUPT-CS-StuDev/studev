namespace StuDev.World;

/** The core selects and orders references into a single day. The original events remain intact. */
internal sealed class DayLayout
{
    private readonly List<LineEvent> events;
    private const int Width = 10;
    private readonly int[] words;
    private readonly int offset;

    public DayLayout(List<LineEvent> events, IReadOnlyList<string>? order = null, LineEvent? selected = null)
    {
        this.events = events;
        order ??= CampusLine.LayerOrder;
        offset = order.Count + 2;
        words = new int[offset + events.Count * Width];
        if (events.Count == 0) return;
        var ids = events.Select(e => e.Id).Order(StringComparer.Ordinal).ToList();
        words[0] = order.Count;
        words[1] = selected is null ? -1 : events.FindIndex(e => e.Id == selected.Id);
        for (int i = 0; i < order.Count; i++) words[2 + i] = Array.IndexOf(CampusLine.LayerOrder, order[i]);
        for (int i = 0; i < events.Count; i++)
        {
            var e = events[i];
            int p = offset + i * Width;
            words[p] = Array.IndexOf(CampusLine.LayerOrder, e.Kind);
            words[p + 1] = e.Start;
            words[p + 2] = e.End;
            words[p + 3] = (int)(e.Layer >> 32);
            words[p + 4] = unchecked((int)e.Layer);
            words[p + 5] = ids.IndexOf(e.Id);
        }
        if (Core.Layers(words, words.Length) != 1) throw new InvalidDataException("课表图层顺序无效。");
    }

    private int Value(int index, int field) => words[offset + Width * index + field];
    private LineEvent Item(int index, int field) => events[Value(index, field)];
    public IEnumerable<LineEvent> Overlaps => Enumerable.Range(0, words[0]).Where(i => Value(i, 6) != 0).Select(i => Item(i, 0));
    public List<LineEvent> Peers => Enumerable.Range(0, words[1]).Select(i => Item(i, 9)).ToList();
    public List<LineEvent> Time => Enumerable.Range(0, words[0]).Select(i => Item(i, 0)).ToList();
    public List<Layered> Layers => Enumerable.Range(0, words[0]).Select(i => new Layered(Item(i, 1), Value(i, 2), Value(i, 7), Value(i, 8))).ToList();
    public List<EventCluster> Clusters
    {
        get
        {
            List<EventCluster> groups = [];
            for (int i = 0; i < words[0]; i++)
            {
                var e = Item(i, 3);
                var front = Item(i, 4);
                if (groups.Count == 0 || groups[^1].Front != front) groups.Add(new(front, [], e.Start, Value(i, 5)));
                groups[^1].Events.Add(e);
            }
            return groups;
        }
    }
}

/** One priority table per calendar. A date only needs the set of kinds present. */
internal sealed class CalendarLayers
{
    private static readonly string[] Kinds = CampusLine.LayerOrder;
    private readonly int[] words = new int[1 + Kinds.Length + (1 << Kinds.Length) * Kinds.Length];

    public CalendarLayers(IReadOnlyList<string> order, bool planning)
    {
        words[0] = planning ? Array.IndexOf(Kinds, "run") : -1;
        for (int i = 0; i < order.Count; i++) words[1 + i] = Array.IndexOf(Kinds, order[i]);
        if (Core.CalendarLayers(words, words.Length) != 1) throw new InvalidDataException("日程图层顺序有误。");
    }

    public List<string> For(IEnumerable<LineEvent> events, bool due, bool run)
    {
        int mask = 0;
        foreach (var e in events) mask |= 1 << Array.IndexOf(Kinds, e.Kind);
        if (due) mask |= 1 << Array.IndexOf(Kinds, "task");
        if (run) mask |= 1 << Array.IndexOf(Kinds, "run");
        int offset = 1 + (mask + 1) * Kinds.Length;
        var row = new List<string>();
        for (int i = 0; i < Kinds.Length && words[offset + i] >= 0; i++) row.Add(Kinds[words[offset + i]]);
        return row;
    }
}
