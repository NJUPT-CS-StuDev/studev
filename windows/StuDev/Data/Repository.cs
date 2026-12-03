// One immutable data release, fetched as needed from the site and kept on disk for offline use, as Android's
// AcademicRepository does: the same files, the same release manifest the website's offline worker reads.
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Text.Json;

namespace StuDev.Data;

public sealed class Repository
{
    public static string Site => Product.Origin;
    // The site compresses what it can (the release pointer is 500 KB raw, 60 KB compressed); say we read compressed.
    private static readonly HttpClient Http = new(new HttpClientHandler { AutomaticDecompression = DecompressionMethods.All })
    {
        Timeout = TimeSpan.FromSeconds(30),
        DefaultRequestVersion = HttpVersion.Version20,
        DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower,
    };
    private static readonly string Root = Storage.CacheFor("campus-v5");
    private static readonly string LegacyRoot = Storage.CacheFor("campus");
    internal static Uri CampusEntry => new(new Uri(Product.CampusOrigin), "/campus-release-v5.json");
    private static string ActiveRelease => Path.Combine(Root, "release.json");
    private static string BundledRelease => Path.Combine(AppContext.BaseDirectory, "campus.zip");
    public DataRelease Release { get; }
    public static event Action<DataRelease>? Retired;
    private int checkedRetirement;
    private void Missing() { if (Interlocked.Exchange(ref checkedRetirement, 1) == 0) Retired?.Invoke(Release); }
    private readonly Dictionary<string, Task<byte[]>> loading = new();
    private readonly SemaphoreSlim searchDownloads = new(12);

    private readonly bool legacy;
    private Repository(DataRelease release, bool legacy = false) { Release = release; this.legacy = legacy; }

    /** Discovery does not activate a release: the files needed by the selected timetable must be readable first. */
    public static Task<Repository> Open()
    {
        var kept = ActiveRelease;
        if (File.Exists(kept))
        {
            try {
                var release = JsonSerializer.Deserialize(File.ReadAllText(kept), FactsJson.Default.DataRelease) ?? throw new InvalidDataException("release manifest");
                Valid(release);
                if (Readable(release)) return Task.FromResult(new Repository(release));
                File.Delete(kept);
            } catch (Exception error) when (error is IOException or InvalidDataException or JsonException) {
                // This cache contains public release routing, never preferences,
                // tasks or credentials. An obsolete shape is discarded outright.
                try { File.Delete(kept); } catch (IOException) { }
            }
        }
        // Prefer the packaged v5 startup facts. An older receipt may have survived eviction of its data,
        // so consulting it first can send an offline upgrade to the network despite a complete v5 bundle.
        if (Bundled() is { } bundled) return Task.FromResult(bundled);

        // Only a complete 4.5 academic cache is a usable fallback. Never rewrite its receipt.
        try
        {
            var previous = Path.Combine(LegacyRoot, "release.json");
            if (File.Exists(previous))
            {
                var release = JsonSerializer.Deserialize(File.ReadAllText(previous), FactsJson.Default.DataRelease)
                    ?? throw new InvalidDataException("previous release manifest");
                Valid(release);
                if (AcademicReadable(release) && release.Twin is null && release.Formats?.Twin is null
                    && StartupFacts(release).All(HasLegacyFact))
                    return Task.FromResult(new Repository(release, legacy: true));
            }
        }
        catch (Exception error) when (error is IOException or InvalidDataException or JsonException) { }
        return Discover();
    }

    // An offline upgrade may have cached the old academic snapshot. Use the new bundled map without
    // activating it as the academic release or touching preferences and previous schedules.
    private static readonly Lazy<Repository?> packaged = new(ReadBundle);
    private static Repository? Bundled() => packaged.Value;
    internal Repository ForMap() => StuDev.Map.TwinAssets.DescribedBy(Release) ? this
        : Bundled() is { } candidate && StuDev.Map.TwinAssets.DescribedBy(candidate.Release) ? candidate : this;

    private static Repository? ReadBundle()
    {
        try
        {
            using var archive = ZipFile.OpenRead(BundledRelease);
            using var file = archive.GetEntry("release.json")?.Open() ?? throw new InvalidDataException("bundled release manifest");
            var release = JsonSerializer.Deserialize(file, FactsJson.Default.DataRelease) ?? throw new InvalidDataException("bundled release manifest");
            Valid(release);
            return Readable(release) && StartupFacts(release).All(path => archive.GetEntry(path) is { Length: > 0 })
                ? new Repository(release) : null;
        }
        catch (Exception error) when (error is IOException or InvalidDataException or JsonException) { return null; }
    }
    private static bool HasLegacyFact(string path)
    {
        var file = new FileInfo(Path.Combine(LegacyRoot, path));
        return file.Exists && file.Length > 0;
    }

    private static IEnumerable<string> StartupFacts(DataRelease release)
    {
        var root = new Uri(new Uri(Product.CampusOrigin), release.Base).AbsolutePath.TrimStart('/');
        var teaching = $"{root}/teaching/{release.Teaching}";
        return [$"{root}/calendar.json", $"{teaching}/term.json", $"{teaching}/periods.json", $"{teaching}/classes.json"];
    }

    public static async Task<Repository> Discover()
    {
        // The shared app release and unversioned campus entry still serve the old Windows app.
        var origin = CampusEntry;
        var text = await ReadEntry(origin.AbsoluteUri, CancellationToken.None);
        var release = JsonSerializer.Deserialize(text, FactsJson.Default.DataRelease) ?? throw new InvalidDataException("release manifest");
        release = release with { Base = new Uri(origin, release.Base).AbsoluteUri,
            MapBase = new Uri(origin, release.MapBase).AbsoluteUri, KnowledgeBase = new Uri(origin, release.KnowledgeBase).AbsoluteUri,
            SearchBase = new Uri(origin, release.SearchBase).AbsoluteUri,
            SearchStableBase = release.SearchStableBase is { } stable ? new Uri(origin, stable).AbsoluteUri : null, TextsBase = new Uri(origin, release.TextsBase).AbsoluteUri,
            Twin = release.Twin is { Manifest: { } manifest, Pack: { } pack }
                ? new TwinArtifacts(ResolveTwinUrl(origin, manifest), ResolveTwinUrl(origin, pack))
                : release.Twin };
        Valid(release);
        if (!Readable(release)) throw new NotSupportedException("校园数据已经更新，这个版本的 StuDev 读不了，请更新到新版本。");
        return new Repository(release);
    }

    private static TwinAsset ResolveTwinUrl(Uri origin, TwinAsset asset)
        => Uri.TryCreate(origin, asset.Url, out var address) ? asset with { Url = address.AbsoluteUri } : asset;

    private static async Task<string> ReadEntry(string entry, CancellationToken cancellation)
    {
        using var request = Get(entry);
        request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
        using var response = await Http.SendAsync(request, cancellation);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsStringAsync(cancellation);
    }

    private static bool AcademicReadable(DataRelease release)
        => release.Formats?.Search == Kernels.Search.WasmSearchNativeMethods.BundleFormat();

    private static bool Readable(DataRelease release) => AcademicReadable(release)
        && StuDev.Map.TwinAssets.DescribedBy(release);

    public void Activate() {
        if (legacy) return;
        Storage.Write(ActiveRelease, JsonSerializer.Serialize(Release, FactsJson.Default.DataRelease));
        try {
            foreach (var file in Directory.EnumerateFiles(Root, "release-*.json")) File.Delete(file);
            foreach (var directory in Directory.EnumerateDirectories(Root).Where(path => Path.GetFileName(path).Contains("__app", StringComparison.Ordinal)))
                if (Path.GetFullPath(directory).StartsWith(Path.GetFullPath(Root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) Directory.Delete(directory, true);
        } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private static void Valid(DataRelease release)
    {
        if (release.Version is null || !System.Text.RegularExpressions.Regex.IsMatch(release.Version, "^[A-Za-z0-9._-]+$") || !Uri.TryCreate(new Uri(Product.CampusOrigin), release.Base, out var factBase) || factBase.Scheme != "https" || factBase.UserInfo.Length != 0 || factBase.Query.Length != 0 || factBase.Fragment.Length != 0 || factBase.AbsolutePath != $"/data/{release.Version}")
            throw new InvalidDataException($"unexpected release {release.Version}");
        if (!System.Text.RegularExpressions.Regex.IsMatch(release.Teaching ?? "", "^[A-Za-z0-9][A-Za-z0-9._-]*$"))
            throw new InvalidDataException("校园学期地址无效。");
        var components = new List<(string? Base, string Prefix)> { (release.MapBase, "space"), (release.KnowledgeBase, "knowledge"), (release.SearchBase, "search"), (release.TextsBase, "texts") };
        if (release.SearchStableBase is { } stable)
        {
            if (stable == release.SearchBase) throw new InvalidDataException("校园搜索包地址无效。");
            components.Add((stable, "search"));
        }
        foreach (var (value, prefix) in components)
            if (value is null || !Uri.TryCreate(new Uri(Product.CampusOrigin), value, out var component) || component.Scheme != "https" || component.UserInfo.Length != 0 || component.Query.Length != 0 || component.Fragment.Length != 0 || !System.Text.RegularExpressions.Regex.IsMatch(component.AbsolutePath, $"^/{prefix}/[A-Za-z0-9._-]+$"))
                throw new InvalidDataException("校园数据入口不完整。");
    }

    private static readonly string MediaRoot = Storage.CacheFor("knowledge-media");

    /** A knowledge picture, named by its full address on one of the hosts the knowledge release lists; kept on disk. */
    public static async Task<byte[]?> Media(string address, IReadOnlyList<string>? hosts)
    {
        if (hosts is null || !hosts.Any(host => address.StartsWith(host + "/", StringComparison.Ordinal))) return null;
        var file = Path.Combine(MediaRoot, Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(address))));
        if (File.Exists(file)) return await File.ReadAllBytesAsync(file);
        try
        {
            var bytes = await Http.GetByteArrayAsync(address);
            Directory.CreateDirectory(MediaRoot);
            await File.WriteAllBytesAsync(file, bytes);
            return bytes;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException) { return null; }
    }

    /** One file of the release, from disk if it was fetched before. */
    public Task<byte[]> Bytes(string path)
    {
        _ = LocalPath(path);
        lock (loading)
        {
            if (!loading.TryGetValue(path, out var task) || task.IsFaulted || task.IsCanceled) loading[path] = task = Fetch(path);
            return task;
        }
    }

    private string LocalPath(string path)
    {
        if (path.Length == 0 || Path.IsPathRooted(path) || path.Contains('\\') || path.Split('/').Any(part => part is "" or "." or ".."))
            throw new ArgumentException($"bad release path {path}");
        var (component, relative) = Component(path);
        return Path.Combine(Root, new Uri(new Uri(Product.CampusOrigin), component).AbsolutePath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar), relative.Replace('/', Path.DirectorySeparatorChar));
    }

    private (string Base, string Relative) Component(string path) => path.Split('/', 2) is [var head, var tail] ? head switch
    {
        "space" => (Release.MapBase, tail), "knowledge" => (Release.KnowledgeBase, tail),
        "search" => (Release.SearchBase, tail), "search-base" => (Release.SearchStableBase ?? throw new InvalidDataException("校园搜索底座未发布。"), tail), "texts" => (Release.TextsBase, tail),
        _ => (Release.Base, path),
    } : (Release.Base, path);
    private string Address(string path) { var (component, relative) = Component(path); return new Uri(new Uri(Product.CampusOrigin), component).AbsoluteUri.TrimEnd('/') + "/" + string.Join('/', relative.Split('/').Select(Uri.EscapeDataString)); }
    private static HttpRequestMessage Get(string url) => new(HttpMethod.Get, url)
    {
        Version = Http.DefaultRequestVersion,
        VersionPolicy = Http.DefaultVersionPolicy,
    };

    /** Native readers of archives use the same downloaded file as other release reads. */
    public async Task<string> LocalFile(string path)
    {
        var file = LocalPath(path);
        if (!File.Exists(file)) await Bytes(path);
        return file;
    }

    private async Task<byte[]> Fetch(string path)
    {
        var file = LocalPath(path);
        if (File.Exists(file)) return await File.ReadAllBytesAsync(file);
        if (legacy)
        {
            var previous = Path.Combine(LegacyRoot, Path.GetRelativePath(Root, file));
            if (File.Exists(previous)) return await File.ReadAllBytesAsync(previous);
        }
        // The package holds immutable startup facts under the same versioned paths as the download cache.
        if ((path.EndsWith(".json", StringComparison.Ordinal) || path == $"space/{Product.Campus}/twin/twin.pack")
            && await BundledBytes(file) is { } bundled)
            return bundled;
        var url = Address(path);
        byte[] bytes;
        try { bytes = await Http.GetByteArrayAsync(url); }
        catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.NotFound) { Missing(); throw; }
        if (path.EndsWith(".json", StringComparison.Ordinal)) using (JsonDocument.Parse(bytes)) { }
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var pending = file + "." + Guid.NewGuid().ToString("N") + ".pending";
        try { await File.WriteAllBytesAsync(pending, bytes); File.Move(pending, file, true); }
        finally { if (File.Exists(pending)) File.Delete(pending); }
        return bytes;
    }

    private static async Task<byte[]?> BundledBytes(string file, CancellationToken cancel = default)
    {
        if (!File.Exists(BundledRelease)) return null;
        using var archive = ZipFile.OpenRead(BundledRelease);
        var entry = archive.GetEntry(Path.GetRelativePath(Root, file).Replace('\\', '/'));
        if (entry is null) return null;
        var bytes = new byte[checked((int)entry.Length)];
        await using var contents = entry.Open();
        await contents.ReadExactlyAsync(bytes, cancel);
        return bytes;
    }

    internal string SearchPackPath(string pack)
    {
        static bool Pack(string name) => System.Text.RegularExpressions.Regex.IsMatch(name, @"^pack-[0-9]+[.]bin$");
        if (Pack(pack)) return $"search/{pack}";
        if (Release.SearchStableBase is { } stable)
        {
            var name = new Uri(new Uri(Product.CampusOrigin), stable).Segments[^1];
            var prefix = $"../{name}/";
            if (pack.StartsWith(prefix, StringComparison.Ordinal) && Pack(pack[prefix.Length..]))
                return "search-base/" + pack[prefix.Length..];
        }
        throw new InvalidDataException("校园搜索包地址无效。");
    }

    /** Read a pack once, combining nearby missing ranges and keeping the named blocks for offline queries. */
    public async Task<byte[][]> Blocks(string path, IReadOnlyList<(long Offset, int Length)> spans, CancellationToken cancel)
    {
        const int gap = 16 * 1024;
        const int maxCombined = 2 * 1024 * 1024;
        if (spans.Any(span => span.Offset < 0 || span.Length <= 0 || span.Offset > long.MaxValue - span.Length))
            throw new ArgumentOutOfRangeException(nameof(spans));
        var whole = LocalPath(path);
        var blocks = new byte[spans.Count][];
        if (File.Exists(whole)) {
            await using var stream = File.OpenRead(whole);
            for (var i = 0; i < spans.Count; i++) {
                var (offset, length) = spans[i];
                if (offset > stream.Length || length > stream.Length - offset) throw new InvalidDataException("离线搜索数据不完整");
                stream.Position = offset;
                blocks[i] = new byte[length];
                await stream.ReadExactlyAsync(blocks[i], cancel);
            }
            return blocks;
        }
        if (await BundledBytes(whole, cancel) is { } bundled)
        {
            for (var i = 0; i < spans.Count; i++) {
                var (offset, length) = spans[i];
                if (offset > bundled.Length || length > bundled.Length - offset) throw new InvalidDataException("随应用发布的搜索索引不完整");
                blocks[i] = bundled.AsSpan((int)offset, length).ToArray();
            }
            return blocks;
        }
        var files = spans.Select(span => whole + "." + span.Offset).ToArray();
        var ranges = new List<List<int>>();
        long start = 0, end = 0;
        foreach (var i in Enumerable.Range(0, spans.Count).OrderBy(i => spans[i].Offset))
        {
            var (offset, length) = spans[i];
            if (File.Exists(files[i]))
            {
                blocks[i] = await File.ReadAllBytesAsync(files[i], cancel);
                if (blocks[i].Length != length) throw new InvalidDataException("离线搜索数据不完整");
                continue;
            }
            if (ranges.Count == 0 || offset - end > gap || Math.Max(end, offset + length) - start > maxCombined)
            {
                ranges.Add([]);
                start = offset;
                end = offset;
            }
            ranges[^1].Add(i);
            end = Math.Max(end, offset + length);
        }
        if (ranges.Count == 0) return blocks;
        var url = Address(path);
        Directory.CreateDirectory(Path.GetDirectoryName(whole)!);
        await Task.WhenAll(ranges.Select(async range =>
        {
            var from = spans[range[0]].Offset;
            var to = range.Max(i => spans[i].Offset + spans[i].Length);
            await searchDownloads.WaitAsync(cancel);
            byte[] got;
            try { got = await ReadRange(url, from, checked((int)(to - from)), cancel); }
            catch (HttpRequestException error) when (error.StatusCode == HttpStatusCode.NotFound) { Missing(); throw; }
            finally { searchDownloads.Release(); }
            foreach (var i in range)
            {
                var (offset, length) = spans[i];
                var part = got.AsSpan((int)(offset - from), length).ToArray();
                var pending = files[i] + "." + Guid.NewGuid().ToString("N") + ".pending";
                try { await File.WriteAllBytesAsync(pending, part, cancel); File.Move(pending, files[i], true); }
                finally { if (File.Exists(pending)) File.Delete(pending); }
                blocks[i] = part;
            }
        }));
        return blocks;
    }

    internal static async Task<byte[]> ReadRange(string url, long offset, int length, CancellationToken cancel = default)
    {
            if (offset < 0 || length <= 0 || offset > long.MaxValue - length) throw new ArgumentOutOfRangeException(nameof(offset));
            using var request = Get(url);
            request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(offset, offset + length - 1);
            using var response = await Http.SendAsync(request, cancel);
            response.EnsureSuccessStatusCode();
            var bytes = await response.Content.ReadAsByteArrayAsync(cancel);
            if (response.StatusCode == System.Net.HttpStatusCode.PartialContent)
            {
                var range = response.Content.Headers.ContentRange;
                if (bytes.Length != length || range?.Unit != "bytes" || range.From != offset || range.To != offset + length - 1)
                    throw new InvalidDataException("服务器返回的搜索数据范围不完整");
                return bytes;
            }
            // HTTP permits a server to ignore Range and return the whole file.
            if (offset > bytes.Length || length > bytes.Length - offset) throw new InvalidDataException("服务器返回的搜索数据不完整");
            return bytes.AsSpan((int)offset, length).ToArray();
    }

    public async Task<T> Read<T>(string path, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> shape) => JsonSerializer.Deserialize(await Bytes(path), shape) ?? throw new InvalidDataException(path);

    private string Teaching => $"teaching/{Release.Teaching}";
    public Task<TeachingTerm> Term() => Read($"{Teaching}/term.json", FactsJson.Default.TeachingTerm);
    public Task<List<TeachingPeriod>> Periods() => Read($"{Teaching}/periods.json", FactsJson.Default.ListTeachingPeriod);
    public Task<List<TeachingClass>> Classes() => Read($"{Teaching}/classes.json", FactsJson.Default.ListTeachingClass);
    public Task<ClassSchedule> Schedule(string klass) => Read($"{Teaching}/classes/{klass}.json", FactsJson.Default.ClassSchedule);
    public Task<List<TeachingMeeting>> Meetings() => Read($"{Teaching}/meetings.json", FactsJson.Default.ListTeachingMeeting);
    public Task<RoomIndex> Rooms() => Read("rooms/index.json", FactsJson.Default.RoomIndex);
    public async Task<RoomDay?> RoomDay(string term, string date)
    {
        try { return await Read($"rooms/{term}/{date}.json", FactsJson.Default.RoomDay); }
        catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.NotFound) { return null; }
    }
    public Task<List<World.CourseMaterials>> Materials() => Read("materials.json", FactsJson.Default.ListCourseMaterials);
    public Task<Dictionary<string, MorningRun>> Runs() => Read("morning-run.json", FactsJson.Default.DictionaryStringMorningRun);
    public Task<List<Lab>> AllLabs() => Release.Labs is null ? Task.FromResult(new List<Lab>()) : Read($"labs/{Release.Labs}/labs.json", FactsJson.Default.ListLab);
    public async Task<List<CalendarTerm>> Calendar() => (await Read("calendar.json", FactsJson.Default.CalendarFile)).Terms;
    public Task<List<Exam>> AllExams() => Release.Exams is null ? Task.FromResult(new List<Exam>()) : Read($"exams/{Release.Exams}/exams.json", FactsJson.Default.ListExam);
    public async Task<List<Exam>> Exams(string klass)
    {
        if (Release.Exams is null) return [];
        var index = await Read($"exams/{Release.Exams}/index.json", FactsJson.Default.ExamIndex);
        return index.Classes.Contains(klass) ? (await Read($"exams/{Release.Exams}/classes/{klass}.json", FactsJson.Default.ClassExams)).Exams : [];
    }
    public async Task<ExamRecord> ExamRecord(string? klass)
    {
        if (Release.Exams is null) return new([], [], null, []);
        var index = await Read($"exams/{Release.Exams}/index.json", FactsJson.Default.ExamIndex);
        var changes = klass is not null && index.Classes.Contains(klass)
            ? (await Read($"exams/{Release.Exams}/classes/{klass}.json", FactsJson.Default.ClassExams)).Changes : [];
        return new(changes, index.Sources, index.Checked, index.History);
    }
    public async Task<List<Lab>> Labs(string klass)
    {
        if (Release.Labs is null) return [];
        var index = await Read($"labs/{Release.Labs}/index.json", FactsJson.Default.LabIndex);
        return index.Classes.Contains(klass) ? (await Read($"labs/{Release.Labs}/classes/{klass}.json", FactsJson.Default.ClassLabs)).Labs : [];
    }
}
