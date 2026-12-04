namespace StuDev.Map;

/** A requested room and the real point where the road network hands over to its building. */
public static class Routing
{
    public static string AccessId(Place place) => place.Routing.GetProperty("id").GetString()!;
    public static bool Indoor(Place place) => AccessId(place) != place.Id;
    public static Place Access(Place place, IReadOnlyDictionary<string, Place> places) => places[AccessId(place)];
    /// <summary>The building a place lies in; a room may route to its own door yet still belongs to one.</summary>
    public static Place Building(Place place, IReadOnlyDictionary<string, Place> places)
    {
        for (Place? at = place; at is not null; at = at.Parent is { } parent ? places.GetValueOrDefault(parent) : null)
            if (at.Kind == "building") return at;
        return Access(place, places);
    }
    /// <summary>A destination without its own routing target is reached once the traveller is inside its building.</summary>
    public static bool SameBuilding(Place from, Place to, IReadOnlyDictionary<string, Place> places) =>
        (to.Kind == "building" || Indoor(to)) && Building(from, places).Id == Building(to, places).Id;
    /// <summary>Whether a place lies inside a building, to be walked to from its entrance when a route stops short of it.</summary>
    public static bool InBuilding(Place place, IReadOnlyDictionary<string, Place> places) => Building(place, places) is { Kind: "building" } home && home.Id != place.Id;
    /// <summary>Where a trip starts or ends on the network: a bicycle is left at the entrance of the building a place lies in.</summary>
    public static System.Text.Json.Nodes.JsonNode Endpoint(Place place, string mode, IReadOnlyDictionary<string, Place> places) =>
        System.Text.Json.Nodes.JsonNode.Parse((mode == "bike" && InBuilding(place, places) ? Building(place, places) : place).Routing.GetRawText())!;
    /// <summary>Whether a route leaves the traveller at the building entrance with the destination still ahead inside.</summary>
    public static bool EntersOnFoot(Place destination, System.Text.Json.Nodes.JsonNode? route, IReadOnlyDictionary<string, Place> places) =>
        InBuilding(destination, places) && route?["maneuvers"]?.AsArray().LastOrDefault()?["room"]?.GetValue<bool>() != true;
    public static string Name(Place place, IReadOnlyDictionary<string, Place> places) => place.Kind switch { "room" => World.Names.Room(place.Id), "floor" => $"{Places.DisplayName(Building(place, places), places)} {Floor(place)} 层", _ => Places.DisplayName(place, places) };
    public static string? Floor(Place place) => place.Floor ?? (place.Kind == "floor" ? place.Id[(place.Id.LastIndexOf('/') + 1)..] : null);
    public static string Location(Place place, IReadOnlyDictionary<string, Place> places) => (place.Kind != "floor" && Floor(place) is { } floor ? $"{floor} 层 · " : "") + Name(place, places);
    public static string Inside(Place place, IReadOnlyDictionary<string, Place> places) => $"进入{Name(Building(place, places), places)}后，前往{Location(place, places)}";
    public static string Duration(double seconds) => seconds < 60 ? "不到 1 分钟" : $"{(int)Math.Ceiling(seconds / 60)} 分钟";
}
