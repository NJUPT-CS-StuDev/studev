using StuDev.World;

namespace StuDev.Map;

public static class Find
{
    private static List<(Place Place, int Score)> Ranked(IEnumerable<Place> places, string said)
    {
        var words = new List<int> { said.Length };
        foreach (var c in said) words.Add(c);
        var offsets = places.Select(place =>
        {
            var offset = words.Count;
            var row = string.Join('\0', new[] { place.Id, place.Kind, place.Category ?? "" }.Concat(place.Names));
            words.Add(row.Length);
            words.Add(place.Tier ?? 3);
            foreach (var c in row) words.Add(c);
            return (place, offset);
        }).ToList();
        var scores = words.ToArray();
        if (Core.PlaceScores(scores, scores.Length) != 1) throw new InvalidDataException("地图地点数据不完整。");
        return offsets.Select(p => (Place: p.place, Score: scores[p.offset])).Where(p => p.Score > 0)
            .OrderByDescending(p => p.Score).ThenBy(p => p.Place.Id, StringComparer.Ordinal).ToList();
    }
    public static List<Place> Places(IEnumerable<Place> places, string query, int limit = 8) => Ranked(places, query).Take(limit).Select(p => p.Place).ToList();
    public static Place Meant(IEnumerable<Place> places, IReadOnlyDictionary<string, Place> byId, string said)
    {
        if (byId.TryGetValue(said.Trim(), out var exact)) return exact;
        var ranked = Ranked(places, said); if (ranked.Count == 0) throw new ArgumentException($"地图里找不到“{said}”。");
        var top = ranked[0]; var rivals = ranked.Where(p => p.Score == top.Score && p.Place.Names.FirstOrDefault() != top.Place.Names.FirstOrDefault()).ToList();
        if (top.Score < 70 && rivals.Count > 0) throw new ArgumentException($"“{said}”可能是：{string.Join("、", new[] { top }.Concat(rivals).Take(4).Select(p => p.Place.Name))}，说具体一点。");
        return top.Place;
    }
    public static double Metres(double[] a, double[] b)
    {
        const double rad = Math.PI / 180;
        var h = Math.Pow(Math.Sin((b[1] - a[1]) * rad / 2), 2) + Math.Cos(a[1] * rad) * Math.Cos(b[1] * rad) * Math.Pow(Math.Sin((b[0] - a[0]) * rad / 2), 2);
        return 6371008.8 * 2 * Math.Asin(Math.Sqrt(Math.Clamp(h, 0, 1)));
    }
    public static List<(Place Place, long Metres)> Around(IEnumerable<Place> places, IReadOnlyDictionary<string, Place> byId, Place near, string what, int limit = 8)
    {
        var from = near.Centre ?? (near.Parent is { } parent ? byId.GetValueOrDefault(parent)?.Centre : null) ?? throw new ArgumentException($"地图上没有“{near.Name}”的位置。");
        return places.Where(p => p.Id != near.Id && p.Kind is "place" or "building" && (p.Category == what || p.Group == what) && p.Centre is not null)
            .Select(p => (Place: p, Metres: (long)Math.Floor(Metres(from, p.Centre!) + .5))).OrderBy(p => p.Metres).ThenBy(p => p.Place.Id, StringComparer.Ordinal).Take(limit).ToList();
    }
}
