using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.Search;

internal static class SearchTest
{
    internal static async Task Check(string root, Action<string, object?, JsonNode?> equal)
    {
        var temp = Path.GetFullPath(@"D:\Temp\codex\studev-native-tests");
        var previous = Environment.GetEnvironmentVariable("STUDEV_DATA_DIR");
        var home = Path.Combine(temp, Guid.NewGuid().ToString("N"));
        Environment.SetEnvironmentVariable("STUDEV_DATA_DIR", home);
        try { await Run(root, home, equal); }
        finally
        {
            Environment.SetEnvironmentVariable("STUDEV_DATA_DIR", previous);
            var resolved = Path.GetFullPath(home);
            if (!resolved.StartsWith(temp + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("Unexpected test data directory");
            if (Directory.Exists(resolved)) Directory.Delete(resolved, true);
        }
    }

    // Keep all types that capture the process data directory beyond the environment change above.
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static async Task Run(string root, string home, Action<string, object?, JsonNode?> equal)
    {
        if (!string.Equals(Storage.Root, home, StringComparison.OrdinalIgnoreCase) || !string.Equals(Storage.Cache, Path.Combine(home, "cache"), StringComparison.OrdinalIgnoreCase))
            throw new IOException("Windows verification did not isolate its data directory");
        var releaseText = await File.ReadAllTextAsync(Path.Combine(root, ".data/campus-release.json"));
        var release = JsonSerializer.Deserialize(releaseText, FactsJson.Default.DataRelease)!;
        var searchFolder = Path.Combine(root, "public", release.SearchBase.TrimStart('/'));
        var activeRelease = Path.Combine(Storage.CacheFor("campus-v5"), "release.json");
        var previousReceipt = Path.Combine(Storage.CacheFor("campus"), "release.json");
        Storage.Write(activeRelease, """{"version":"retired-public","base":"/data/retired-public"}""");
        Storage.Write(previousReceipt, "rollback receipt stays intact");
        var bundle = Path.Combine(AppContext.BaseDirectory, "campus.zip");
        using (var file = new FileStream(bundle, FileMode.CreateNew))
        {
            using var zip = new ZipArchive(file, ZipArchiveMode.Create);
            using (var manifestEntry = new StreamWriter(zip.CreateEntry("release.json").Open())) manifestEntry.Write(releaseText);
            var factRoot = release.Base.TrimStart('/');
            var teaching = $"{factRoot}/teaching/{release.Teaching}";
            foreach (var fact in new[] { $"{factRoot}/calendar.json", $"{teaching}/term.json", $"{teaching}/periods.json" })
                zip.CreateEntryFromFile(Path.Combine(root, "public", fact), fact);
        }
        Repository repository;
        try
        {
            repository = await Repository.Open();
            // A newer local receipt may have been saved by the old client before upgrading.
            var obsolete = release with { Version = "v5-r20990101120000000", Base = "/data/v5-r20990101120000000", BuiltAt = "2099-01-01T12:00:00Z" };
            var oldCalendar = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(root, "public", release.Base.TrimStart('/'), "calendar.json")))!.AsObject();
            oldCalendar.Remove("guide");
            var oldRoot = Path.Combine(Storage.CacheFor("campus-v5"), obsolete.Base.TrimStart('/'));
            Storage.Write(Path.Combine(oldRoot, "calendar.json"), oldCalendar.ToJsonString());
            foreach (var fact in new[] { "term.json", "periods.json" })
                Storage.Write(Path.Combine(oldRoot, "teaching", release.Teaching, fact), "{}");
            Storage.Write(activeRelease, JsonSerializer.Serialize(obsolete, FactsJson.Default.DataRelease));
            Storage.Write(Storage.PathFor("upgrade.personal"), "unchanged");
            var upgraded = await Repository.Open();
            equal("legacy calendar cannot displace compatible packaged facts", upgraded.Release.Version, JsonValue.Create(release.Version));
            equal("old receipt removed and personal state retained", !File.Exists(activeRelease) && Storage.Read("upgrade.personal") == "unchanged", JsonValue.Create(true));
            await TimetableSourcesTest.Check(root, repository, equal);
        }
        finally { File.Delete(bundle); }
        equal("an invalid v5 cache receipt opens the bundled semester without the public catalogue", repository.Release.Version, JsonValue.Create(release.Version));
        equal("invalid v5 receipt is discarded", File.Exists(activeRelease), JsonValue.Create(false));
        foreach (var name in new[] { "preferences.json", "tasks.json", "account.json" }) Storage.Write(Storage.PathFor(name), "personal state");
        equal("activation saves the v5 receipt", repository.TryActivate() && File.Exists(activeRelease), JsonValue.Create(true));
        // A second window finished checking a withdrawal while the first was still loading the old data.
        var newer = release with { Version = "v5-r20990101120000001", Base = "/data/v5-r20990101120000001" };
        var withdrawn = new Repository(newer, async url =>
        {
            var path = new Uri(url).AbsolutePath[(newer.Base.Length + 1)..];
            var bytes = await File.ReadAllBytesAsync(Path.Combine(root, "public", release.Base.TrimStart('/'), path));
            if (path != "calendar.json") return bytes;
            var calendar = JsonNode.Parse(bytes)!;
            calendar["guide"]!["notices"] = new JsonObject();
            calendar["help"] = new JsonObject();
            return Encoding.UTF8.GetBytes(calendar.ToJsonString());
        });
        await withdrawn.Calendar();
        await withdrawn.Term();
        await withdrawn.Periods();
        equal("a late older receipt cannot undo a withdrawal", withdrawn.TryActivate() && !repository.TryActivate(), JsonValue.Create(true));
        var restarted = await Repository.Open();
        var quiet = await restarted.Stored.Calendar();
        equal("offline startup retains the newer validated receipt", restarted.Release.Version == newer.Version &&
            quiet.Guide.Notices.Count == 0 && quiet.Help.Count == 0, JsonValue.Create(true));
        equal("activation leaves the previous application's receipt unchanged", File.ReadAllText(previousReceipt), JsonValue.Create("rollback receipt stays intact"));
        foreach (var name in new[] { "preferences.json", "tasks.json", "account.json" }) equal($"activation preserves {name}", Storage.Read(name), JsonValue.Create("personal state"));
        var manifest = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(searchFolder, "manifest.json")))!;
        var index = manifest["index"]!;
        var pack = manifest["packs"]![(int)index["pack"]!]!.GetValue<string>();
        var packFile = Path.GetFullPath(Path.Combine(searchFolder, pack));
        await using var server = new Packs(Path.GetDirectoryName(packFile)!);
        server.WrongRange = true;
        var rejected = false;
        try { await Repository.ReadRange(server.Address + Path.GetFileName(packFile), (long)index["offset"]!, (int)index["bytes"]!); }
        catch (InvalidDataException) { rejected = true; }
        equal("malformed search range is a data error", rejected, JsonValue.Create(true));
        var requested = server.Requests;
        server.Redirect = true;
        rejected = false;
        try { await Repository.ReadRange(server.Address + Path.GetFileName(packFile), (long)index["offset"]!, (int)index["bytes"]!); }
        catch (HttpRequestException error) when (error.StatusCode == HttpStatusCode.Found) { rejected = true; }
        equal("search rejects redirects rather than fetching an unapproved data path", rejected && server.Requests == requested + 1, JsonValue.Create(true));
        // The index and complete packs are the actual immutable data snapshot.
        foreach (var component in new[] { release.SearchBase, release.SearchStableBase }.OfType<string>())
        {
            var path = component.TrimStart('/');
            var cachedSearch = Path.Combine(Storage.CacheFor("campus-v5"), path);
            Directory.CreateDirectory(cachedSearch);
            foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "public", path)))
                File.Copy(file, Path.Combine(cachedSearch, Path.GetFileName(file)), true);
        }
        using var search = new NativeSearch(repository);
        var running = search.Page("101", 10, "relevance", new JsonObject(), 0, CancellationToken.None);
        search.Dispose();
        var answer = await running;
        equal("disposing during a query finishes the active query", answer.Results.Any(r => r["title"]?.GetValue<string>() == "教1-101"), JsonValue.Create(true));
        var closed = false;
        try { await search.Options(); } catch (ObjectDisposedException) { closed = true; }
        equal("a closed search rejects a new query", closed, JsonValue.Create(true));
        using var reopened = new NativeSearch(repository);
        var again = await reopened.Page("101", 10, "relevance", new JsonObject(), 0, CancellationToken.None);
        equal("a new engine reads the cached release", again.Results.Select(r => r["url"]!.GetValue<string>()), new JsonArray(answer.Results.Select(r => (JsonNode?)r["url"]!.DeepClone()).ToArray()));
        foreach (var source in new[] { "njupt-general-free-exams", "njupt-survival-guide" })
        {
            var community = await reopened.Page("", 5, "date_desc", new JsonObject { ["sourceIds"] = new JsonArray(source) }, 0, CancellationToken.None);
            equal("community filter: " + source, community.Results.Count > 0 && community.Results.All(item => (string?)item["source"] == source), JsonValue.Create(true));
        }
    }

    private sealed class Packs : IAsyncDisposable
    {
        private readonly TcpListener listener = new(IPAddress.Loopback, 0);
        private readonly CancellationTokenSource stop = new();
        private readonly List<Task> requests = [];
        private readonly Task accepting;
        private readonly string folder;
        public string Address { get; }
        public volatile bool WrongRange;
        public volatile bool Redirect;
        public int Requests => Volatile.Read(ref requestsServed);
        private int requestsServed;

        public Packs(string folder)
        {
            this.folder = folder;
            listener.Start();
            Address = $"http://127.0.0.1:{((IPEndPoint)listener.LocalEndpoint).Port}/";
            accepting = Accept();
        }

        private async Task Accept()
        {
            try { while (!stop.IsCancellationRequested) requests.Add(Serve(await listener.AcceptTcpClientAsync(stop.Token))); }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }

        private async Task Serve(TcpClient client)
        {
            using (client)
            {
                var stream = client.GetStream();
                using var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true);
                var request = (await reader.ReadLineAsync())!.Split(' ');
                string? line; string? range = null;
                while (!string.IsNullOrEmpty(line = await reader.ReadLineAsync()))
                    if (line.StartsWith("Range:", StringComparison.OrdinalIgnoreCase)) range = line[6..].Trim();
                Interlocked.Increment(ref requestsServed);
                if (Redirect)
                {
                    var redirect = $"HTTP/1.1 302 Found\r\nLocation: {Address}unapproved.bin\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    await stream.WriteAsync(Encoding.ASCII.GetBytes(redirect));
                    return;
                }
                var bounds = range![6..].Split('-').Select(long.Parse).ToArray();
                await using var file = File.OpenRead(Path.Combine(folder, Path.GetFileName(request[1])));
                var length = checked((int)(bounds[1] - bounds[0] + 1));
                var bytes = new byte[length];
                file.Position = bounds[0];
                await file.ReadExactlyAsync(bytes);
                var shift = WrongRange ? 1 : 0; WrongRange = false;
                var headers = $"HTTP/1.1 206 Partial Content\r\nContent-Length: {length}\r\nContent-Range: bytes {bounds[0] + shift}-{bounds[1] + shift}/{file.Length}\r\nConnection: close\r\n\r\n";
                await stream.WriteAsync(Encoding.ASCII.GetBytes(headers));
                await stream.WriteAsync(bytes);
            }
        }

        public async ValueTask DisposeAsync()
        {
            stop.Cancel();
            await accepting;
            listener.Stop();
            await Task.WhenAll(requests);
            stop.Dispose();
        }
    }
}
