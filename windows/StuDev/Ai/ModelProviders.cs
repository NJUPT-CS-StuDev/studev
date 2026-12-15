using System.Text.Json.Nodes;
using StuDev.Data;

namespace StuDev.Ai;

internal sealed record ProviderModel(string Id, bool Enabled = true);

internal sealed record ModelProvider(string Id, string Name, string Address, string Key, bool Enabled, List<ProviderModel> Models)
{
    public bool IsFree => Id == ModelChoice.Free.ProviderId;
    public string ModelName(string id) => IsFree && id == ModelChoice.Free.ModelId ? Assistant.Shared.FreeService.ModelName : id;

    public JsonObject ToJson() => new()
    {
        ["id"] = Id,
        ["name"] = Name,
        ["address"] = Address,
        ["key"] = Key,
        ["enabled"] = Enabled,
        ["models"] = new JsonArray([.. Models.Select(model => (JsonNode)new JsonObject { ["id"] = model.Id, ["enabled"] = model.Enabled })]),
    };
    public static ModelProvider Of(JsonObject value) => new(
        (string)value["id"]!, (string)value["name"]!, (string)value["address"]!, (string)value["key"]!,
        (bool)value["enabled"]!, [.. value["models"]!.AsArray().Select(model => new ProviderModel((string)model!["id"]!, (bool)model["enabled"]!))]);
}

/** This device's model catalogue. The address, models and key are saved together under the user's DPAPI protection. */
internal sealed class ModelProviders
{
    private const string FileName = "ai/providers.bin";
    private static readonly ModelProvider Free = new(ModelChoice.Free.ProviderId, Assistant.Shared.FreeService.ProviderName, "", "", true, [new(ModelChoice.Free.ModelId)]);
    public static readonly ModelProviders Shared = Read();
    private List<ModelProvider> configured;
    public IReadOnlyList<ModelProvider> Visible => configured;
    public IEnumerable<ModelProvider> Available => Visible.Where(provider => provider.Enabled && provider.Key.Length > 0 && provider.Models.Any(model => model.Enabled)).Prepend(Free);
    public event Action? Changed;

    private ModelProviders(List<ModelProvider> providers) => configured = providers;

    public ModelProvider? Find(string id) => id == Free.Id ? Free : configured.FirstOrDefault(provider => provider.Id == id);

    public string? Resolve(ModelChoice selection, out Own? connection)
    {
        connection = null;
        if (selection == ModelChoice.Free) return null;
        var provider = Find(selection.ProviderId);
        if (provider is null || !provider.Enabled || provider.IsFree) return "原服务商已停用或移除。请先选择服务商和模型。";
        if (!provider.Models.Any(model => model.Id == selection.ModelId && model.Enabled)) return "所选模型已停用或移除。请先选择一个模型。";
        if (provider.Key.Length == 0) return "请先在「模型服务」里填写服务商的密钥。";
        if (Models.AddressError(provider.Address) is { } wrong) return wrong;
        connection = new(provider.Address, selection.ModelId, provider.Key);
        return null;
    }

    public void Put(ModelProvider provider)
    {
        var index = configured.FindIndex(value => value.Id == provider.Id);
        var next = configured.ToList();
        if (index < 0) next.Add(provider);
        else next[index] = provider;
        Save(next);
    }

    public void Remove(string id) => Save([.. configured.Where(provider => provider.Id != id)]);

    private void Save(List<ModelProvider> providers)
    {
        var record = new JsonObject
        {
            ["providers"] = new JsonArray([.. providers.Select(provider => (JsonNode)provider.ToJson())]),
        };
        Secure.Write(FileName, record.ToJsonString());
        configured = providers;
        Changed?.Invoke();
    }

    private static ModelProviders Read()
    {
        if (Secure.Read(FileName) is not { } record) return new([]);
        var providers = JsonNode.Parse(record)!["providers"]!.AsArray().Select(provider => ModelProvider.Of(provider!.AsObject()));
        return new([.. providers.Where(provider => Guid.TryParseExact(provider.Id, "N", out _))]);
    }
}
