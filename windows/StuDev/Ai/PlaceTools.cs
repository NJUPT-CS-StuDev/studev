using System.Text.Json.Nodes;
using StuDev.Map;

namespace StuDev.Ai;

internal static class PlaceTools
{
    internal static string NameOf(Place place) => place.Kind == "room" ? place.Id[(place.Id.IndexOf('/') + 1)..] : place.Names.FirstOrDefault() ?? place.Id;

    internal static JsonObject Route(Place from, Place to, string mode, IReadOnlyDictionary<string, Place> places, Func<Kernels.Wayfind.Router> router)
    {
        var url = $"/map/?from={Uri.EscapeDataString(from.Id)}&nav={Uri.EscapeDataString(to.Id)}" + (mode == "bike" ? "&mode=bike" : "");
        var context = Routing.Context(from, to, mode, places);
        var result = new JsonObject { ["from"] = NameOf(from), ["to"] = NameOf(to), ["url"] = url };
        if (context.WithinBuilding)
        {
            result["scope"] = "within-building";
            result["building"] = context.Building;
            result["steps"] = new JsonArray($"起点：{context.FromLocation}", $"目的地：{context.Location}");
            if (Routing.Floor(from) is { } fromFloor) result["from_floor"] = fromFloor;
            if (Routing.Floor(to) is { } toFloor) result["to_floor"] = toFloor;
            return result;
        }
        if (context.SamePlace)
        {
            result["scope"] = "same-place";
            result["steps"] = new JsonArray("起点和终点相同");
            return result;
        }
        var routes = Routing.Routes(router(), Routing.Endpoint(from, mode, places), to, mode, places, 1);
        if (routes.Count == 0) throw new ArgumentException($"地图里没有从{NameOf(from)}到{NameOf(to)}的路。");
        var route = routes[0]!;
        result["distance_m"] = (long)Math.Round((double)route["distance_m"]!, MidpointRounding.AwayFromZero);
        result["duration_s"] = (long)Math.Round((double)route["duration_s"]!, MidpointRounding.AwayFromZero);
        var entry = Routing.EntersOnFoot(to, route, places);
        var entrance = context.Entrance(entry);
        result["steps"] = new JsonArray([.. Routing.Instructions(route, entrance).Select(s => (JsonNode)s)]);
        if (entrance is not null)
        {
            result["scope"] = "to-entrance";
            result["arrival"] = entrance;
            if (Routing.Floor(to) is { } level) result["floor"] = level;
            if (entry) result["steps"]!.AsArray().Add((JsonNode?)JsonValue.Create(Routing.Inside(to, places)));
        }
        return result;
    }
}
