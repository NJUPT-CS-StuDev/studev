// What every page reads: the data release, one's settings, and one's line through the term, loaded once and kept
// fresh when the class changes. Android's CampusModel, for Windows.
using StuDev.Data;
using StuDev.Me;
using StuDev.Timetable.Personal;

namespace StuDev.World;

/** Whose timetable is shown when it is not one's own: a class, a teacher, a room or a course, by its name. */
public sealed record Who(string Type, string Id)
{
    public string Title => Type switch { "teacher" => $"{Id} 老师", "room" => Names.Room(Id), _ => Id };
}

public sealed class Campus
{
    public static Campus Shared { get; } = new();
    public Preferences Preferences { get; } = Preferences.Load();
    public Tasks Tasks { get; } = new(Account.Shared.User?.Id ?? "");
    internal sealed record Semester(Repository Source, PersonalLine Personal, List<TeachingClass> Classes, IReadOnlySet<ScheduleSource> Missing);
    private Repository? root;
    private Dictionary<string, Semester> year = [];
    private DateOnly? viewing;
    internal Semester? At(DateOnly day)
    {
        var id = CampusDay.SemesterOn(Calendar, day)?.Schedule?.Teaching ?? root?.Release.Teaching;
        return id == null ? null : year.GetValueOrDefault(id);
    }
    private Semester? Current => At(viewing ?? CampusDay.Today());
    public void ShowDate(DateOnly? date) => viewing = date;
    public CampusLine? LiveLine => At(CampusDay.Today())?.Personal.Line;
    public Repository? Repository => Current?.Source;
    public CampusLine? Line => Current?.Personal.Line;
    public Selection? Selected => Current?.Personal.Selected;
    public List<TeachingClass> Classes => Current?.Classes ?? [];
    public TeachingTerm? Term => Line?.Term;
    public List<TeachingPeriod> Periods => Line?.Periods ?? [];
    private CalendarFile? dates;
    public List<CalendarTerm> Calendar => dates?.Terms ?? [];
    public string? Advice(string key) => dates?.Advice(key);
    public List<Lab> ClassLabs => Current?.Personal.ClassLabs ?? [];
    public List<Lab> PersonalLabs => Current?.Personal.PersonalLabs ?? [];
    public List<TeachingMeeting> BaseMeetings => Current?.Personal.BaseMeetings ?? [];
    public MorningRun? Run => Current?.Personal.Run;
    public MorningRun? Notice => Current?.Personal.Notice;
    public string? RunLink => Current?.Personal.RunLink;
    public IReadOnlySet<ScheduleSource> Missing => Current?.Missing ?? new HashSet<ScheduleSource>();
    public string? Error { get; private set; }
    public string? UpdateError { get; private set; }
    /** The site publishes data only a newer StuDev reads; set once that is found, until the app is updated. */
    public bool AppRequired { get; private set; }
    public event Action? Changed;
    private Task? loading;
    private Task? updating;
    private bool checkedRelease;
    private bool rediscovered;
    private int generation;
    private DateTime checkedAt = DateTime.MinValue;
    private readonly Microsoft.UI.Xaml.DispatcherTimer refreshClock = new() { Interval = TimeSpan.FromMinutes(10) };

    private Campus()
    {
        var dispatcher = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        Data.Repository.Retired += release => dispatcher.TryEnqueue(() => {
            if (root?.Release.Version == release.Version) _ = Refresh();
        });
        Account.Shared.Changed += () => dispatcher.TryEnqueue(() => {
            var owner = Account.Shared.User?.Id ?? "";
            if (Preferences.Owner == owner && Tasks.Owner == owner) return;
            generation++;
            Preferences.Select(owner);
            Tasks.Select(owner);
            year.Clear();
            App.Window?.Close();
            Changed?.Invoke();
            ReloadPersonal();
        });
        refreshClock.Tick += (_, _) => Resume();
        refreshClock.Start();
        Preferences.Changed += changed => { if (changed.Overlaps(SettingsSync.Line)) { loading = null; _ = Load(); } };
        Tasks.Changed += () => { foreach (var term in year.Values) term.Personal.Line.Tasks = Tasks.Live.ToList(); Changed?.Invoke(); };
    }

    public Task Load() => loading ??= Fetch();
    public void ReloadPersonal() { loading = Fetch(); }

    /** Imported schedules never enter assistant tool results. */
    public async Task<CampusLine?> SharedLine()
    {
        if (Selected is { Plan.Empty: true }) return Line;
        if (Repository is not { } repo || Term is not { } term || dates is not { } calendar) return null;
        var shared = await PersonalLine.Read(repo.Stored, Preferences, new(new(), ""), Preferences.Class, term, Periods, calendar, new ScheduleReads());
        shared.Line.Tasks = Tasks.Live.ToList();
        return shared.Line;
    }

    /** Someone else's line through the term, as Android's TimetableScreen gathers it: their lessons, labs and exams. */
    public async Task<CampusLine?> LineOf(Who who)
    {
        if (Repository is not { } repo || Term is not { } term || dates is not { } calendar) return null;
        var meetings = who.Type switch
        {
            "class" => (await repo.Schedule(who.Id)).Meetings,
            "teacher" => (await repo.Meetings()).Where(m => m.Teachers.Any(t => t.Name == who.Id)).ToList(),
            "course" => (await repo.Meetings()).Where(m => Names.Course(m.Course.Name) == who.Id).ToList(),
            "room" => (await repo.Meetings()).Where(m => m.Room == who.Id).ToList(),
            _ => throw new ArgumentException($"no timetable of a {who.Type}"),
        };
        var labs = who.Type switch
        {
            "class" => await repo.Labs(who.Id),
            "teacher" => (await repo.AllLabs()).Where(l => l.Teachers.Contains(who.Id)).ToList(),
            "course" => (await repo.AllLabs()).Where(l => Names.Course(l.Course.Name) == who.Id).ToList(),
            _ => (await repo.AllLabs()).Where(l => l.Room == who.Id).ToList(),
        };
        var exams = who.Type switch
        {
            "class" => await repo.Exams(who.Id),
            "course" => (await repo.AllExams()).Where(x => Names.Course(x.Course.Name) == who.Id).ToList(),
            _ => [],
        };
        return new CampusLine(term, Periods, meetings, labs, exams, CampusLine.HolidaysOf(calendar.Terms), calendar) { Order = Line?.Order ?? CampusLine.LayerOrder, HiddenLayers = Line?.HiddenLayers ?? [] };
    }
    /** After a failure: start again from the release kept on disk, or the site's latest. */
    /** Asks every page to draw again, as after a change only the page itself knows of. */
    public void Touch() => Changed?.Invoke();
    public void Retry() { Error = null; loading = null; _ = Load(); }
    public Task Refresh() => updating ??= Update();
    /** Foreground and an open window share one ten-minute data refresh cadence. */
    public void Resume() { if (Repository is not null && DateTime.UtcNow - checkedAt >= TimeSpan.FromMinutes(10)) _ = Refresh(); }
    private async Task Update()
    {
        checkedAt = DateTime.UtcNow;
        try
        {
            var latest = await Data.Repository.Discover();
            UpdateError = null;
            if (root == null || Data.Repository.Newer(latest.Release, root.Release) ||
                (root.Release.Version == latest.Release.Version && year.Values.Any(t => t.Missing.Count > 0)))
            {
                loading = Fetch(latest);
                await loading;
            }
        }
        catch (Exception error) when (error is HttpRequestException or IOException or TaskCanceledException or System.Text.Json.JsonException or InvalidDataException)
        { UpdateError = "暂时无法检查更新，继续使用已保存的校园数据。"; }
        catch (NotSupportedException error) { UpdateError = error.Message; AppRequired = true; }
        finally { updating = null; Changed?.Invoke(); }
    }

    private async Task Fetch(Repository? source = null, bool reopen = false)
    {
        var version = ++generation;
        try
        {
            var release = source ?? (reopen ? null : root) ?? await Data.Repository.Open();
            var files = source == null ? release.Stored : release;
            // A new snapshot is only activated after reading its complete academic year.
            var calendar = await files.Calendar();
            var entries = calendar.Terms.Where(t => t.Schedule != null).Cast<CalendarTerm?>().DefaultIfEmpty().ToList();
            if (entries[0] != null && !entries.Any(t => t?.Schedule?.Teaching == release.Release.Teaching))
                throw new InvalidDataException("学期不在校历内");
            async Task<Semester> Read(CalendarTerm? entry)
            {
                var repo = release.ForSemester(entry);
                var facts = source == null ? repo.Stored : repo;
                var parts = new ScheduleReads();
                var classes = parts.Read(ScheduleSource.Classes, facts.Classes);
                var term = await facts.Term();
                var periods = await facts.Periods();
                if (term.Term != repo.Release.Teaching || term.Weeks is not { Count: > 0 } || periods.Count == 0 ||
                    entry != null && entry.Start != term.Weeks[0].Start) throw new InvalidDataException();
                var local = new PlanStore(term.Term).Read();
                var personal = await PersonalLine.Read(facts, Preferences, local, Preferences.Class, term, periods, calendar, parts);
                return new(repo, personal, await classes ?? [], parts.Missing.ToHashSet());
            }
            var terms = await Task.WhenAll(entries.Select(Read));
            if (version != generation || terms.Any(t => t.Personal.Selected.Local.Owner != (Account.Shared.User?.Id ?? ""))) return;
            var next = terms.ToDictionary(t => t.Source.Release.Teaching);
            var sync = terms.Any(t => !year.ContainsKey(t.Source.Release.Teaching) || t.Personal.Selected.Local is { Dirty: true } or { Revision: null });
            foreach (var item in terms) item.Personal.Line.Tasks = Tasks.Live.ToList();
            if (!release.TryActivate())
            {
                loading = Fetch(reopen: true);
                await loading;
                return;
            }
            root = release;
            dates = calendar;
            year = next;
            if (sync) App.Syncing?.Soon();
            Error = null;
        }
        catch (NotSupportedException error) { Error = error.Message; AppRequired = true; loading = null; }
        catch (HttpRequestException e) when (e.StatusCode == System.Net.HttpStatusCode.NotFound && source is null && Repository is null && !rediscovered)
        {
            // The release kept on disk was retired from the site before its files were all fetched: start from the latest.
            rediscovered = true;
            try { loading = Fetch(await Data.Repository.Discover()); await loading; return; }
            catch (Exception again) when (again is HttpRequestException or IOException or TaskCanceledException or InvalidDataException) { Error = "暂时连不上 StuDev，请检查网络后重试。"; loading = null; }
        }
        catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException)
        {
            if (source is not null && Repository is not null) UpdateError = "更新未完成，继续使用已保存的校园数据。";
            else Error = "暂时连不上 StuDev，请检查网络后重试。";
            loading = null;
        }
        catch (Exception error) when (error is System.Text.Json.JsonException or InvalidDataException)
        {
            if (source is not null && Repository is not null) UpdateError = "新版校园数据无法读取，已保留当前版本。";
            else Error = "校园数据暂时无法加载，请检查应用是否有新版本。";
            loading = null;
        }
        Changed?.Invoke();
        if (source == null && Repository is not null && (!checkedRelease || year.Values.Any(item => item.Missing.Count > 0))) { checkedRelease = true; _ = Refresh(); }
    }
}
