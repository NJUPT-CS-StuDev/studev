using System.Text.Json.Nodes;

namespace StuDev.Map;

public readonly record struct RouteContext(bool SamePlace, bool WithinBuilding, bool IndoorWalk, string Building,
    string? FromLocation, string Location, bool ToEntrance)
{
    public bool NeedsRoute => !SamePlace && !WithinBuilding;
    public string? Entrance(bool entersOnFoot) => NeedsRoute && (ToEntrance || entersOnFoot) ? Building + "入口" : null;
}

/** A requested room and the real point where the road network hands over to its building. */
public static class Routing
{
    public static string AccessId(Place place) => place.Routing.GetProperty("id").GetString()!;
    public static Place Access(Place place, IReadOnlyDictionary<string, Place> places) => places[AccessId(place)];
    /// <summary>The building a place lies in; a room may route to its own door yet still belongs to one.</summary>
    public static Place Building(Place place, IReadOnlyDictionary<string, Place> places)
    {
        for (Place? at = place; at is not null; at = at.Parent is { } parent ? places.GetValueOrDefault(parent) : null)
            if (at.Kind == "building") return at;
        return Access(place, places);
    }
    /// <summary>Only an explicitly chosen entrance or a mapped door locates an indoor walk's start.
    /// Preserve that possibility while cycling so that changing back to walking can still reach the door.</summary>
    public static RouteContext Context(Place? from, Place to, string mode, IReadOnlyDictionary<string, Place> places)
    {
        var home = Building(to, places);
        var samePlace = from?.Id == to.Id;
        var sameBuilding = home.Kind == "building" && from is not null && Building(from, places).Id == home.Id;
        var toEntrance = Access(to, places).Kind == "building";
        var indoorWalk = sameBuilding && !samePlace && !toEntrance
            && from is { Kind: not "floor" } && (from.Kind == "building" || Access(from, places).Kind != "building");
        return new(samePlace, sameBuilding && (!indoorWalk || mode == "bike"), indoorWalk, Name(home, places),
            from is null ? null : Location(from, places), Location(to, places), toEntrance);
    }
    /// <summary>Whether a place lies inside a building, to be walked to from its entrance when a route stops short of it.</summary>
    public static bool InBuilding(Place place, IReadOnlyDictionary<string, Place> places) => Building(place, places) is { Kind: "building" } home && home.Id != place.Id;
    /// <summary>Where a trip starts or ends on the network: a bicycle is left at the entrance of the building a place lies in.</summary>
    public static JsonNode Endpoint(Place place, string mode, IReadOnlyDictionary<string, Place> places) =>
        JsonNode.Parse((mode == "bike" && InBuilding(place, places) ? Building(place, places) : place).Routing.GetRawText())!;
    internal static JsonArray Routes(Kernels.Wayfind.Router router, JsonNode origin, Place destination, string mode,
        IReadOnlyDictionary<string, Place> places, int alternatives)
    {
        var request = new JsonObject { ["origin"] = origin, ["destination"] = Endpoint(destination, mode, places),
            ["mode"] = mode, ["avoid_steps"] = false, ["max_snap_distance_m"] = 100, ["alternatives"] = alternatives };
        return JsonNode.Parse(router.Route(request.ToJsonString()))!["routes"]!.AsArray();
    }
    public static IEnumerable<string> Instructions(JsonNode route, string? entrance) =>
        route["maneuvers"]!.AsArray().Select(step => entrance is not null && (string?)step!["type"] == "arrive"
            ? $"到达{entrance}" : (string)step!["instruction"]!);
    /// <summary>Whether a route leaves the traveller at the building entrance with the destination still ahead inside.</summary>
    public static bool EntersOnFoot(Place destination, JsonNode route, IReadOnlyDictionary<string, Place> places) =>
        InBuilding(destination, places) && route["maneuvers"]?.AsArray().LastOrDefault()?["room"]?.GetValue<bool>() != true;
    public static string Name(Place place, IReadOnlyDictionary<string, Place> places) => place.Kind switch { "room" => World.Names.Room(place.Id), "floor" => $"{Places.DisplayName(Building(place, places), places)} {Floor(place)} 层", _ => Places.DisplayName(place, places) };
    public static string? Floor(Place place) => place.Floor ?? (place.Kind == "floor" ? place.Id[(place.Id.LastIndexOf('/') + 1)..] : null);
    public static string Location(Place place, IReadOnlyDictionary<string, Place> places) => (place.Kind != "floor" && Floor(place) is { } floor ? $"{floor} 层 · " : "") + Name(place, places);
    public static string Inside(Place place, IReadOnlyDictionary<string, Place> places) => $"进入{Name(Building(place, places), places)}后，前往{Location(place, places)}";
    public static string Duration(double seconds) => seconds < 60 ? "不到 1 分钟" : $"{(int)Math.Ceiling(seconds / 60)} 分钟";
}
