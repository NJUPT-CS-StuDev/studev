using System.Text.Json;
using StuDev.Data;

namespace StuDev.Map;

/** One place of the campus as the map release names it: a building, a room, a shop, a gate; its opening hours joined. */
public sealed record Place(string Id, string Kind, List<string> Names, string? Parent, double[]? Centre, string? Category, string? Group, int? Tier, int? Levels, JsonElement? Hours, JsonElement Routing, string? Floor = null, int? Seats = null, List<string>? RoomKinds = null)
{
    public string Name => Names.FirstOrDefault() ?? (Kind == "room" ? World.Names.Room(Id) : "未命名地点");
}
public sealed record OpeningRecord(JsonElement Hours);
/** The buildings as the model lays them out (model.json): their shapes and heights, and each floor's plate, rooms and cores. */
public sealed record ModelBuilding(string Id, int Levels, double Height, JsonElement Geometry);
public sealed record ModelPart(string? Id, string? Kind, JsonElement Geometry);
public sealed record ModelFloor(int Level, JsonElement Plate, List<ModelPart> Cores, List<ModelPart> Rooms);
public sealed record CampusModel(List<ModelBuilding> Buildings, Dictionary<string, ModelFloor> Floors);

/** The campus's places and its walking network, read from the data release; the map's drawing is not here. */
public sealed class Space(List<Place> places, string network)
{
    public List<Place> Places { get; } = places;
    public Dictionary<string, Place> ById { get; } = places.ToDictionary(p => p.Id);
    public string Network { get; } = network;
    public static async Task<Space> Load(Repository repo) => (await LoadWithSources(repo)).Space;

    // The walker consumes these same normalized bytes, without reserializing
    // the view model or downloading a second copy of the map.
    internal static async Task<(Space Space, byte[] Entities, byte[] Network)> LoadWithSources(Repository repo)
    {
        var root = $"space/{Product.Campus}/";
        var entities = repo.Bytes(root + "entities.json"); var network = repo.Bytes(root + "network.json"); var hours = repo.Read("hours.json", FactsJson.Default.DictionaryStringOpeningRecord); var rooms = repo.Rooms();
        await Task.WhenAll(entities, network, hours, rooms);
        using var networkDocument = JsonDocument.Parse(network.Result);
        if (!networkDocument.RootElement.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String
            || format.GetString() != TwinAssets.WayfindFormat)
            throw new InvalidDataException("导航数据与校园发布清单的格式不一致。");
        var targets = networkDocument.RootElement.GetProperty("targets");
        var places = JsonSerializer.Deserialize(entities.Result, FactsJson.Default.ListPlace)
            ?? throw new InvalidDataException("地图实体为空。");
        var joined = places.Select(place =>
        {
            if (place.Routing.GetProperty("type").GetString() != "target" || place.Routing.GetProperty("id").GetString() is not { } target || !targets.TryGetProperty(target, out _)) throw new InvalidDataException("地图缺少真实导航接入点。");
            var room = rooms.Result.Rooms.FirstOrDefault(room => room.Id == place.Id);
            var joined = room is null ? place : place with { Names = place.Names.Concat(room.Names).Distinct().ToList(), Seats = room.Seats, RoomKinds = room.Kinds };
            return hours.Result.TryGetValue(place.Id, out var opening) ? joined with { Hours = opening.Hours } : joined;
        }).ToList();
        return (new Space(joined, System.Text.Encoding.UTF8.GetString(network.Result)), entities.Result, network.Result);
    }
}
