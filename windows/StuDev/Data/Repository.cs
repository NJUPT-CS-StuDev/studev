// One immutable data release, fetched as needed from the site and kept on disk for offline use, as Android's
// AcademicRepository does: the same files, the same release manifest the website's offline worker reads.
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace StuDev.Data;

public sealed class Repository
{
    public static string Site => Product.Origin;
    // Campus downloads are compressed when available and never follow a different data entry.
    private static readonly HttpClient Http = new(new HttpClientHandler
    {
        AutomaticDecompression = DecompressionMethods.All,
        AllowAutoRedirect = false,
    })
    {
        Timeout = TimeSpan.FromSeconds(30),
        DefaultRequestVersion = HttpVersion.Version20,
        DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower,
    };
    private static readonly string Root = Storage.CacheFor("campus-v5");
    internal static Uri CampusEntry => new(new Uri(Product.CampusOrigin), "/campus-release-v5.json");
    private static string ActiveRelease => Path.Combine(Root, "release.json");
    private static string BundledRelease => Path.Combine(AppContext.BaseDirectory, "campus.zip");
    public DataRelease Release { get; }
    public static event Action<DataRelease>? Retired;
    private int checkedRetirement;
    private void Missing() { if (Interlocked.Exchange(ref checkedRetirement, 1) == 0) Retired?.Invoke(Release); }
    private readonly Dictionary<string, Task<byte[]>> loading = new();
    private readonly SemaphoreSlim searchDownloads = new(12);

    private readonly Func<string, Task<byte[]>>? download;
    private Repository? stored;
    private Repository(DataRelease release) : this(release, Http.GetByteArrayAsync) { }
    internal Repository(DataRelease release, Func<string, Task<byte[]>>? download) => (Release, this.download) = (release, download);
    public Repository Stored => download == null ? this : stored ??= new Repository(Release, null);
    internal Repository ForSemester(CalendarTerm? term)
    {
        if (term?.Schedule is not { } schedule) return this;
        var id = schedule.Teaching;
        if (term.Number is < 1 or > 2 || id != Release.Teaching[..^1] + term.Number)
            throw new InvalidDataException("校历与课表不一致");
        var scoped = Release with { Teaching = id, Exams = schedule.Exams ? id : null, Labs = schedule.Labs ? id : null, Rooms = id };
        return scoped == Release ? this : new Repository(scoped, download);
    }

    public string? ExamTerm => Release.Exams == Release.Teaching ? Release.Exams : null;
    public string? LabTerm => Release.Labs == Release.Teaching ? Release.Labs : null;

    // The tray and a separately launched window can finish downloads out of order.
    // Serialize only the local receipt comparison and replacement, never the downloads.
    private static T WithReceipt<T>(Func<DataRelease?, T> apply)
    {
        var key = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Root.ToUpperInvariant())));
        using var gate = new Mutex(false, @"Local\StuDev.Campus." + key);
        try { gate.WaitOne(); }
        catch (AbandonedMutexException) { /* Storage.Write replaces the receipt atomically. */ }
        try
        {
            DataRelease? current = null;
            if (File.Exists(ActiveRelease))
            {
                try
                {
                    var saved = ReadRelease(File.ReadAllText(ActiveRelease));
                    if (Valid(saved)) current = saved;
                }
                catch (Exception error) when (error is InvalidDataException or JsonException) { }
                if (current == null) File.Delete(ActiveRelease);
            }
            return apply(current);
        }
        finally { gate.ReleaseMutex(); }
    }

    /** Discovery does not activate a release: the semester clock must be readable first. */
    public static async Task<Repository> Open()
    {
        while (WithReceipt(current => current) is { } release)
        {
            var bundle = packaged.Value?.Source;
            if (bundle != null && !Newer(release, bundle.Release)) return bundle;
            try
            {
                if (StartupFacts(release).All(HasFact))
                {
                    // An older client may have activated a calendar with a different contract.
                    var cached = new Repository(release);
                    await cached.Stored.Calendar();
                    return cached;
                }
            }
            catch (Exception error) when (error is IOException or InvalidDataException or JsonException) { }
            // A newer validated receipt may have arrived while the old calendar was being checked.
            if (WithReceipt(current =>
            {
                if (current?.Version != release.Version) return false;
                File.Delete(ActiveRelease);
                return true;
            })) break;
        }
        return packaged.Value is { } bundled ? bundled.Source : await Discover();
    }

    // Both semesters and the search index use one immutable ZIP directory. Every
    // entry stream shares its file position, so a read owns it until disposal.
    private static readonly Lazy<(Repository Source, ZipArchive Archive)?> packaged = new(ReadBundle);
    private static readonly SemaphoreSlim bundleRead = new(1, 1);

    private static DataRelease ReadRelease(string text)
        => JsonSerializer.Deserialize(text, FactsJson.Default.DataRelease) ?? throw new InvalidDataException("release manifest");

    private static (Repository Source, ZipArchive Archive)? ReadBundle()
    {
        FileStream? stream = null;
        try
        {
            stream = File.Open(BundledRelease, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            var archive = new ZipArchive(stream, ZipArchiveMode.Read);
            using var file = archive.GetEntry("release.json")?.Open() ?? throw new InvalidDataException("bundled release manifest");
            var release = JsonSerializer.Deserialize(file, FactsJson.Default.DataRelease) ?? throw new InvalidDataException("bundled release manifest");
            if (!Valid(release) || !StartupFacts(release).All(path => archive.GetEntry(path) is { Length: > 0 }))
                throw new InvalidDataException("incomplete bundled release");
            return (new Repository(release), archive);
        }
        catch (Exception error) when (error is IOException or InvalidDataException or JsonException)
        {
            stream?.Dispose();
            return null;
        }
    }

    private static string[] StartupFacts(DataRelease release)
    {
        var root = release.Base.TrimStart('/');
        var teaching = $"{root}/teaching/{release.Teaching}";
        return [$"{root}/calendar.json", $"{teaching}/term.json", $"{teaching}/periods.json"];
    }

    private static bool HasFact(string path)
        => new FileInfo(Path.Combine(Root, path)) is { Exists: true, Length: > 0 };

    public static async Task<Repository> Discover()
    {
        var release = ReadRelease(await ReadEntry(CampusEntry.AbsoluteUri, CancellationToken.None));
        if (!ValidPaths(release)) throw new InvalidDataException("校园数据入口不完整。");
        if (!Readable(release)) throw new NotSupportedException("校园数据已经更新，这个版本的 StuDev 读不了，请更新到新版本。");
        return new Repository(release);
    }

    private static async Task<string> ReadEntry(string entry, CancellationToken cancellation)
    {
        using var request = Get(entry);
        request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
        using var response = await Http.SendAsync(request, cancellation);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsStringAsync(cancellation);
    }

    private static bool Readable(DataRelease release)
        => release.Formats?.Search == Kernels.Search.WasmSearchNativeMethods.BundleFormat()
            && StuDev.Map.TwinAssets.DescribedBy(release);

    internal static bool Newer(DataRelease candidate, DataRelease current)
    {
        if (candidate.Version == current.Version) return false;
        var order = DateTimeOffset.Compare(DateTimeOffset.Parse(candidate.BuiltAt), DateTimeOffset.Parse(current.BuiltAt));
        // Repackaging the same teaching facts can still update map and search resources.
        return order > 0 || order == 0 && string.CompareOrdinal(candidate.Version, current.Version) > 0;
    }

    internal static bool Valid(DataRelease release) => ValidPaths(release) && Readable(release);

    private static bool ValidPaths(DataRelease release)
    {
        static bool Token(string? value) => value is not null && Regex.IsMatch(value, @"\A[A-Za-z0-9][A-Za-z0-9._-]*\z");
        static bool V5Path(string? value, string directory) => value is not null
            && Regex.IsMatch(value, $@"\A/{directory}/v5-[A-Za-z0-9._-]+\z");
        return release.Version is not null && Regex.IsMatch(release.Version, @"\Av5-[A-Za-z0-9._-]+\z")
            && release.Base == $"/data/{release.Version}" && Token(release.Teaching) && DateTimeOffset.TryParse(release.BuiltAt, out _)
            && (release.Exams is null || Token(release.Exams)) && (release.Labs is null || Token(release.Labs))
            && V5Path(release.MapBase, "space") && V5Path(release.KnowledgeBase, "knowledge")
            && V5Path(release.SearchBase, "search") && V5Path(release.TextsBase, "texts")
            && (release.SearchStableBase is null || release.SearchStableBase != release.SearchBase
                && V5Path(release.SearchStableBase, "search"));
    }

    public bool TryActivate() => WithReceipt(current =>
    {
        if (current?.Version == Release.Version) return true;
        if (current != null && Newer(current, Release)) return false;
        Storage.Write(ActiveRelease, JsonSerializer.Serialize(Release, FactsJson.Default.DataRelease));
        return true;
    });

    private static string MediaRoot => Path.Combine(Root, "media");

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
        if (path.Length == 0 || Path.IsPathRooted(path) || path.Contains('\\')
            || path.Split('/').Any(part => part.Length == 0 || part.EndsWith('.') || part.EndsWith(' ')
                || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0))
            throw new ArgumentException($"bad release path {path}");
        var (component, relative) = Component(path);
        return Path.Combine(Root, component.TrimStart('/').Replace('/', Path.DirectorySeparatorChar), relative.Replace('/', Path.DirectorySeparatorChar));
    }

    private (string Base, string Relative) Component(string path) => path.Split('/', 2) is [var head, var tail] ? head switch
    {
        "space" => (Release.MapBase, tail), "knowledge" => (Release.KnowledgeBase, tail),
        "search" => (Release.SearchBase, tail), "search-base" => (Release.SearchStableBase ?? throw new InvalidDataException("校园搜索底座未发布。"), tail), "texts" => (Release.TextsBase, tail),
        _ => (Release.Base, path),
    } : (Release.Base, path);
    private string Address(string path) { var (component, relative) = Component(path); return new Uri(CampusEntry, component + "/" + string.Join('/', relative.Split('/').Select(Uri.EscapeDataString))).AbsoluteUri; }
    private static HttpRequestMessage Get(string url) => new(HttpMethod.Get, url)
    {
        Version = Http.DefaultRequestVersion,
        VersionPolicy = Http.DefaultVersionPolicy,
    };

    private async Task<byte[]> Fetch(string path)
    {
        var file = LocalPath(path);
        if (File.Exists(file)) return await File.ReadAllBytesAsync(file);
        // The package holds immutable startup facts under the same versioned paths as the download cache.
        if ((path.EndsWith(".json", StringComparison.Ordinal) || path == $"space/{Product.Campus}/twin/twin.pack")
            && await BundledBytes(file) is { } bundled)
            return bundled;
        if (download == null) throw new FileNotFoundException(path);
        var url = Address(path);
        byte[] bytes;
        try { bytes = await download(url); }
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
        if (packaged.Value is not { } bundle) return null;
        var path = Path.GetRelativePath(Root, file).Replace('\\', '/');
        await bundleRead.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            var entry = bundle.Archive.GetEntry(path);
            if (entry is null) return null;
            var bytes = new byte[checked((int)entry.Length)];
            using var contents = entry.Open();
            await contents.ReadExactlyAsync(bytes, cancel).ConfigureAwait(false);
            return bytes;
        }
        finally { bundleRead.Release(); }
    }

    internal string SearchPackPath(string pack)
    {
        static bool Pack(string name) => System.Text.RegularExpressions.Regex.IsMatch(name, @"^pack-[0-9]+[.]bin$");
        if (Pack(pack)) return $"search/{pack}";
        if (Release.SearchStableBase is { } stable)
        {
            var name = stable[(stable.LastIndexOf('/') + 1)..];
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

    public async Task<T> Read<T>(string path, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> shape, Func<T, bool>? accept = null)
    {
        var bytes = await Bytes(path);
        try
        {
            var value = JsonSerializer.Deserialize(bytes, shape);
            if (value is null || accept != null && !accept(value)) throw new InvalidDataException(path);
            return value;
        }
        catch (Exception e) when (e is JsonException or InvalidDataException)
        {
            // Do not persist an error page that happened to be valid JSON.
            lock (loading)
            {
                if (loading.TryGetValue(path, out var read) && read.IsCompletedSuccessfully && ReferenceEquals(bytes, read.Result))
                {
                    loading.Remove(path);
                    var file = LocalPath(path);
                    if (File.Exists(file)) File.Delete(file);
                }
            }
            throw;
        }
    }

    private string Teaching => $"teaching/{Release.Teaching}";
    private TeachingTerm? semester;
    public async Task<TeachingTerm> Term() => semester ??= await Read($"{Teaching}/term.json", FactsJson.Default.TeachingTerm);
    internal async Task<string> TimetableRoot() => (await Term()).ObservedAt is null
        ? throw new InvalidDataException("本学期暂无班级课表") : Teaching;
    public Task<List<TeachingPeriod>> Periods() => Read($"{Teaching}/periods.json", FactsJson.Default.ListTeachingPeriod);
    public async Task<List<TeachingClass>> Classes() => await Read($"{await TimetableRoot()}/classes.json", FactsJson.Default.ListTeachingClass, rows => rows.TrueForAll(c => c?.Id != null && c.Name != null && c.Practice != null));
    public async Task<ClassSchedule> Schedule(string klass) => await Read($"{await TimetableRoot()}/classes/{klass}.json", FactsJson.Default.ClassSchedule, s => s.Klass?.Id == klass && ScheduleReads.Valid(s.Meetings));
    public async Task<List<TeachingMeeting>> Meetings() => await Read($"{await TimetableRoot()}/meetings.json", FactsJson.Default.ListTeachingMeeting, ScheduleReads.Valid);
    public Task<RoomIndex> Rooms() => Read("rooms/index.json", FactsJson.Default.RoomIndex);
    public async Task<RoomDay?> RoomDay(string date)
    {
        try
        {
            var term = ForSemester(World.CampusDay.SemesterOn((await Calendar()).Terms, World.Clock.Parse(date))).Release.Rooms;
            return await Read($"rooms/{term}/{date}.json", FactsJson.Default.RoomDay);
        }
        catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.NotFound) { return null; }
    }
    public Task<List<World.CourseMaterials>> Materials() => Read("materials.json", FactsJson.Default.ListCourseMaterials);
    public Task<Dictionary<string, MorningRun>> Runs() => Read("morning-run.json", FactsJson.Default.DictionaryStringMorningRun);
    public Task<List<Lab>> AllLabs() => LabTerm is null ? Task.FromResult(new List<Lab>()) : Read($"labs/{LabTerm}/labs.json", FactsJson.Default.ListLab, ScheduleReads.Valid);
    private CalendarFile? calendar;
    public async Task<CalendarFile> Calendar()
    {
        if (calendar != null) return calendar;
        var file = await Read("calendar.json", FactsJson.Default.CalendarFile, c => c.Valid());
        return calendar = file with { Terms = file.Terms.OrderBy(t => t.Start, StringComparer.Ordinal).ToList() };
    }
    public Task<List<Exam>> AllExams() => ExamTerm is null ? Task.FromResult(new List<Exam>()) : Read($"exams/{ExamTerm}/exams.json", FactsJson.Default.ListExam, ScheduleReads.Valid);
    private async Task<ExamIndex> ExamIndex()
    {
        return await Read($"exams/{ExamTerm}/index.json", FactsJson.Default.ExamIndex,
            i => i.Classes != null && i.Sources != null && i.History != null);
    }
    public async Task<List<Exam>> Exams(string klass)
    {
        if (ExamTerm is null) return [];
        var index = await ExamIndex();
        return index.Classes.Contains(klass) ? (await Read($"exams/{ExamTerm}/classes/{klass}.json", FactsJson.Default.ClassExams, x => x.Changes != null && ScheduleReads.Valid(x.Exams))).Exams : [];
    }
    public async Task<ExamRecord> ExamRecord(string? klass)
    {
        if (ExamTerm is null) return new([], [], null, []);
        var index = await ExamIndex();
        var changes = klass is not null && index.Classes.Contains(klass)
            ? (await Read($"exams/{ExamTerm}/classes/{klass}.json", FactsJson.Default.ClassExams, x => x.Changes != null && ScheduleReads.Valid(x.Exams))).Changes : [];
        return new(changes, index.Sources, index.Checked, index.History);
    }
    public async Task<List<Lab>> Labs(string klass)
    {
        if (LabTerm is null) return [];
        var index = await Read($"labs/{LabTerm}/index.json", FactsJson.Default.LabIndex, i => i.Classes != null);
        return index.Classes.Contains(klass) ? (await Read($"labs/{LabTerm}/classes/{klass}.json", FactsJson.Default.ClassLabs, x => ScheduleReads.Valid(x.Labs))).Labs : [];
    }
}
