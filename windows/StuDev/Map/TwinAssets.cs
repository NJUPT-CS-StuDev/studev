using System.Security.Cryptography;
using System.Text.Json;
using StuDev.Data;

namespace StuDev.Map;

internal sealed record BasemapLabel(string Kind, string Text, double[] At, int Tier, double? Bearing);
internal sealed record TwinAssets(byte[] Manifest, byte[] Pack, List<BasemapLabel> Labels)
{
    internal const string Format = "njupt-twin/2";
    internal const string WayfindFormat = "wayfind-graph/2";
    private const int ManifestLimit = 32 * 1024 * 1024;
    private const int PackLimit = 512 * 1024 * 1024;
    private static string Prefix => $"space/{Product.Campus}/twin/";

    internal static bool DescribedBy(DataRelease release) => release.Formats is { Twin: Format, Wayfind: WayfindFormat }
        && release.Twin is { Manifest: { } manifest, Pack: { } pack }
        && Matches(release, manifest, "manifest.json", ManifestLimit)
        && Matches(release, pack, "twin.pack", PackLimit);

    private static bool Matches(DataRelease release, TwinAsset asset, string filename, int limit)
    {
        if (asset.Bytes <= 0 || asset.Bytes > limit || asset.Sha256 is not { Length: 64 }
            || !asset.Sha256.All(Uri.IsHexDigit)
            || !Uri.TryCreate(new Uri(Product.CampusOrigin), release.MapBase, out var map)
            || !Uri.TryCreate(new Uri(Product.CampusOrigin), asset.Url, out var url)) return false;
        var expected = new Uri($"{map.AbsoluteUri.TrimEnd('/')}/{Uri.EscapeDataString(Product.Campus)}/twin/{filename}");
        return url.Scheme == "https" && url.UserInfo.Length == 0 && url.Query.Length == 0 && url.Fragment.Length == 0
            && url.AbsoluteUri == expected.AbsoluteUri;
    }

    internal static async Task<TwinAssets> Load(Repository repo)
    {
        if (!DescribedBy(repo.Release)) throw new InvalidDataException("这个校园数据版本未提供可读的孪生地图。");
        var manifest = repo.Bytes(Prefix + "manifest.json");
        var pack = repo.Bytes(Prefix + "twin.pack");
        await Task.WhenAll(manifest, pack);
        Verify(manifest.Result, repo.Release.Twin!.Manifest);
        Verify(pack.Result, repo.Release.Twin.Pack);
        using var json = JsonDocument.Parse(manifest.Result);
        if (json.RootElement.GetProperty("format").GetString() != Format || json.RootElement.GetProperty("pack").GetString() != "twin.pack")
            throw new InvalidDataException("孪生地图清单不符合当前格式。");
        return new TwinAssets(manifest.Result, pack.Result, ReadLabels(json.RootElement));
    }

    private static void Verify(byte[] data, TwinAsset asset)
    {
        if (data.LongLength != asset.Bytes || !Convert.ToHexString(SHA256.HashData(data)).Equals(asset.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("孪生地图的校验值与发布清单不一致。");
    }

    internal static List<BasemapLabel> ReadLabels(JsonElement root)
    {
        var result = new List<BasemapLabel>();
        if (!root.TryGetProperty("labels", out var labels) || labels.ValueKind != JsonValueKind.Array) return result;
        foreach (var label in labels.EnumerateArray().Take(512))
        {
            if (label.ValueKind != JsonValueKind.Object
                || !label.TryGetProperty("kind", out var kind) || kind.ValueKind != JsonValueKind.String
                || kind.GetString() is not ("way" or "water" or "green" or "sport" or "surface" or "context")
                || !label.TryGetProperty("text", out var name) || name.ValueKind != JsonValueKind.String
                || name.GetString() is not { Length: > 0 and <= 100 } text
                || !label.TryGetProperty("tier", out var rank) || rank.ValueKind != JsonValueKind.Number
                || !rank.TryGetInt32(out var tier) || tier is < 1 or > 3
                || !label.TryGetProperty("at", out var position) || position.ValueKind != JsonValueKind.Array
                || position.GetArrayLength() != 3 || position.EnumerateArray().Any(x => x.ValueKind != JsonValueKind.Number)) continue;
            var at = position.EnumerateArray().Select(x => x.GetDouble()).ToArray();
            if (at.Any(x => !double.IsFinite(x)) || Math.Abs(at[0]) > 180 || Math.Abs(at[1]) > 85.051129 || Math.Abs(at[2]) > 2000) continue;
            var turn = label.TryGetProperty("bearing", out var b) && b.ValueKind == JsonValueKind.Number
                && b.TryGetDouble(out var degrees) && degrees >= 0 && degrees < 360 ? (double?)degrees : null;
            result.Add(new BasemapLabel(kind.GetString()!, text, at, tier, turn));
        }
        return result;
    }
}
