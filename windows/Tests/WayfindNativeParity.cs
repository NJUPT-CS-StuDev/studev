using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using StuDev.Kernels.Wayfind;
using StuDev.Map;

// Runs without WinUI, an online map or a graphics device.
internal static class WayfindNativeParity
{
    private const string FixtureSha = "b94a5dce1bc3e0136d5411801a609e2117fbdb885cc7971bebfbb0eac0872cb0";
    private const string GraphSha = "7be80c4a035a4d9e24dfe360575edb7a8ccc80520747666035ce2ed47a4bd525";
    private const string WebsiteWasmSha = "7ce90f74384601faa9fc795f259f06726821d6bea793055b9744f743c0804222";
    private const string FixedCasesSha = "4258378b490fde9bb3787092f19842c9549e63ec8417afb1e8202dba936723bb";

    internal static void Run(string graphPath, string fixturePath)
    {
        var graph = File.ReadAllBytes(graphPath);
        var fixtureBytes = File.ReadAllBytes(fixturePath);
        var fixture = JsonNode.Parse(fixtureBytes)!;
        if (Convert.ToHexStringLower(SHA256.HashData(fixtureBytes)) != FixtureSha
            || Convert.ToHexStringLower(SHA256.HashData(graph)) != GraphSha
            || (string?)fixture["graphSha"] != GraphSha
            || (string?)fixture["schema"] != "studev-wayfind-native-parity/1"
            || (string?)fixture["officialWayfind"]?["wasmSha"] != WebsiteWasmSha
            || (string?)fixture["fixed17RequestsSha"] != FixedCasesSha)
            throw new InvalidDataException("Not the official campus and website parity inputs.");

        using var router = new Router(Encoding.UTF8.GetString(graph));
        var fixedCases = 0;
        var mixedCases = 0;
        var plannerCards = 0;
        var liveMessages = 0;
        var fixes = 0;
        foreach (var row in fixture["rows"]!.AsArray())
        {
            var id = (string)row!["id"]!;
            var fixedCase = (string?)row["purpose"] == "fixed17";
            if (fixedCase) fixedCases++;
            else if ((string?)row["purpose"] == "mixed-bike") mixedCases++;
            else throw new InvalidDataException($"Unexpected fixture group in {id}");

            var responses = JsonNode.Parse(router.Route(row["request"]!.ToJsonString()))!["routes"]!.AsArray();
            var expected = row["routes"]!.AsArray();
            if (responses.Count != expected.Count) throw new InvalidDataException($"{id}: different alternatives");
            for (var alternative = 0; alternative < responses.Count; alternative++)
            {
                var route = responses[alternative]!;
                var reference = expected[alternative]!;
                Verify(reference["route"], route, $"{id}.route[{alternative}]");
                foreach (var step in route["maneuvers"]!.AsArray())
                {
                    var instruction = (string)step!["instruction"]!;
                    if (!string.Equals(Places.RouteText(instruction), instruction, StringComparison.Ordinal))
                        throw new InvalidDataException($"{id}: planner changed the literal kernel instruction");
                    if (fixedCase) plannerCards++;
                }

                using var navigator = new Navigator(route.ToJsonString());
                var actual = new JsonArray();
                JsonNode? previous = null;
                var i = 0;
                foreach (var input in reference["fixes"]!.AsArray())
                {
                    var fix = input!.AsArray();
                    var update = JsonNode.Parse(navigator.Update((double)fix[0]!, (double)fix[1]!, (int)fix[2]!,
                        (double)fix[3]!, (double?)fix[4], (double)fix[5]!))!;
                    var next = Project(update);
                    if (fixedCase)
                    {
                        liveMessages += update["voice_prompts"]!.AsArray().Count;
                        fixes++;
                    }
                    if (!JsonNode.DeepEquals(next, previous))
                    {
                        previous = next.DeepClone();
                        next["i"] = i;
                        actual.Add(next);
                    }
                    i++;
                }
                Verify(reference["changes"], actual, $"{id}.live[{alternative}]");
            }
        }
        if ((fixedCases, mixedCases, plannerCards, liveMessages, fixes) != (17, 2, 162, 150, 5430))
            throw new InvalidDataException("The parity corpus did not execute in full.");
        Console.WriteLine($"Wayfind parity: {fixedCases} exact cases, {plannerCards} cards, {fixes} fixes, {liveMessages} live messages; {mixedCases} separate bike cases.");
    }

    private static JsonObject Project(JsonNode update) => new()
    {
        ["mode"] = update["active_mode"]?.DeepClone(),
        ["level"] = update["matched_level"]!.DeepClone(),
        ["off_route"] = update["off_route"]!.DeepClone(),
        ["arrived"] = update["arrived"]!.DeepClone(),
        ["current"] = Step(update["current"]?["maneuver"]),
        ["next"] = Step(update["next"]?["maneuver"]),
        ["voice"] = update["voice_prompts"]!.DeepClone(),
    };

    private static JsonObject? Step(JsonNode? maneuver)
    {
        if (maneuver is null) return null;
        var result = new JsonObject();
        foreach (var field in new[] { "type", "modifier", "instruction", "choice", "guidance_level", "target_label", "following_actions" })
            result[field] = maneuver[field]?.DeepClone();
        return result;
    }

    private static void Verify(JsonNode? expected, JsonNode? actual, string path)
    {
        if (expected is JsonObject eo && actual is JsonObject ao)
        {
            if (eo.Count != ao.Count || eo.Any(x => !ao.ContainsKey(x.Key)))
                throw new InvalidDataException($"{path}: different object fields");
            foreach (var (key, value) in eo) Verify(value, ao[key], $"{path}.{key}");
            return;
        }
        if (expected is JsonArray ea && actual is JsonArray aa)
        {
            if (ea.Count != aa.Count) throw new InvalidDataException($"{path}: different sequence length ({ea.Count}, {aa.Count})");
            for (var i = 0; i < ea.Count; i++) Verify(ea[i], aa[i], $"{path}[{i}]");
            return;
        }
        // Bearings are sensitive to native/WASM math on the shortest graph edges.
        // Never relax strings, decisions, ordering, or the presence of cue fields.
        var bearing = path.EndsWith(".bearing_before", StringComparison.Ordinal)
            || path.EndsWith(".bearing_after", StringComparison.Ordinal);
        if (expected is JsonValue ev && actual is JsonValue av
            && ev.TryGetValue<double>(out var x) && av.TryGetValue<double>(out var y)
            && double.IsFinite(x) && double.IsFinite(y))
        {
            var delta = Math.Abs(x - y);
            if (bearing && x is >= 0 and < 360 && y is >= 0 and < 360)
                delta = Math.Min(delta, 360 - delta);
            if (delta <= (bearing ? 1e-5 : 1e-8)) return;
        }
        if (!JsonNode.DeepEquals(expected, actual))
            throw new InvalidDataException($"{path}: expected {expected}, got {actual}");
    }
}
