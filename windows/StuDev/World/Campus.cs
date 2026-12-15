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
    public Repository? Repository { get; private set; }
    public CampusLine? Line { get; private set; }
    public Selection? Selected { get; private set; }
    public List<TeachingClass> Classes { get; private set; } = [];
    public TeachingTerm? Term { get; private set; }
    public List<TeachingPeriod> Periods { get; private set; } = [];
    public List<CalendarTerm> Calendar { get; private set; } = [];
    public List<Lab> ClassLabs { get; private set; } = [];
    public List<Lab> PersonalLabs { get; private set; } = [];
    public List<TeachingMeeting> BaseMeetings { get; private set; } = [];
    public MorningRun? Run { get; private set; }
    public IReadOnlySet<ScheduleSource> Missing { get; private set; } = new HashSet<ScheduleSource>();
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
            if (Repository?.Release == release) _ = Refresh();
        });
        Account.Shared.Changed += () => dispatcher.TryEnqueue(() => {
            var owner = Account.Shared.User?.Id ?? "";
            if (Preferences.Owner == owner && Tasks.Owner == owner) return;
            generation++;
            Preferences.Select(owner);
            Tasks.Select(owner);
            ClassLabs = []; PersonalLabs = [];
            Line = null; Selected = null; BaseMeetings = [];
            App.Window?.Close();
            Changed?.Invoke();
            ReloadPersonal();
        });
        refreshClock.Tick += (_, _) => Resume();
        refreshClock.Start();
        Preferences.Changed += changed => { if (changed.Overlaps(SettingsSync.Line)) { loading = null; _ = Load(); } };
        Tasks.Changed += () => { if (Line is { } line) line.Tasks = Tasks.Live.ToList(); Changed?.Invoke(); };
    }

    public Task Load() => loading ??= Fetch();
    public void ReloadPersonal() { loading = Fetch(); }

    /** Imported schedules never enter assistant tool results. */
    public async Task<CampusLine?> SharedLine()
    {
        if (Selected is { Plan.Empty: true }) return Line;
        if (Repository is not { } repo || Term is not { } term) return null;
        var shared = await PersonalLine.Read(repo.Stored, Preferences, new(new(), ""), Preferences.Class, term, Periods, Calendar, new ScheduleReads());
        shared.Line.Tasks = Tasks.Live.ToList();
        return shared.Line;
    }

    /** Someone else's line through the term, as Android's TimetableScreen gathers it: their lessons, labs and exams. */
    public async Task<CampusLine?> LineOf(Who who)
    {
        if (Repository is not { } repo || Term is not { } term) return null;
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
        return new CampusLine(term, Periods, meetings, labs, exams, CampusLine.HolidaysOf(Calendar)) { Order = Line?.Order ?? CampusLine.LayerOrder, HiddenLayers = Line?.HiddenLayers ?? [] };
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
            if (Repository?.Release != latest.Release || Missing.Count > 0) { loading = Fetch(latest); await loading; }
        }
        catch (Exception error) when (error is HttpRequestException or IOException or TaskCanceledException or System.Text.Json.JsonException or InvalidDataException)
        { UpdateError = "暂时无法检查更新，继续使用已保存的校园数据。"; }
        catch (NotSupportedException error) { UpdateError = error.Message; AppRequired = true; }
        finally { updating = null; Changed?.Invoke(); }
    }

    private async Task Fetch(Repository? source = null)
    {
        var version = ++generation;
        try
        {
            var repo = source ?? Repository ?? await Data.Repository.Open();
            // On a cold start the UI reads only installed records. Discovery can repair
            // missing parts in the background without blocking a local edit or export.
            var facts = source == null ? repo.Stored : repo;
            var reads = new ScheduleReads();
            var termTask = facts.Term(); var periodsTask = facts.Periods();
            var classesTask = reads.Read(ScheduleSource.Classes, facts.Classes);
            var calendarTask = reads.Read(ScheduleSource.Calendar, facts.Calendar);
            await Task.WhenAll(termTask, periodsTask, classesTask, calendarTask);
            if (version != generation) return;
            var classes = classesTask.Result ?? [];
            var term = termTask.Result; var periods = periodsTask.Result; var calendar = calendarTask.Result ?? [];
            if (term.Term != repo.Release.Teaching || term.Weeks is not { Count: > 0 } || periods.Count == 0) throw new InvalidDataException();
            var local = new PlanStore(term.Term).Read();
            var personal = await PersonalLine.Read(facts, Preferences, local, Preferences.Class, term, periods, calendar, reads);
            if (version != generation || local.Owner != (Account.Shared.User?.Id ?? "")) return;
            personal.Line.Tasks = Tasks.Live.ToList();
            var first = Selected == null || Selected.Local.Owner != local.Owner || term.Term != Term?.Term;
            Selected = personal.Selected;
            if (local.Revision != null && (first || local.Dirty)) App.Syncing?.Soon();
            repo.Activate();
            Missing = reads.Missing;
            Repository = repo; Classes = classes; Term = term; Periods = periods; Calendar = calendar;
            BaseMeetings = personal.BaseMeetings; ClassLabs = personal.ClassLabs; PersonalLabs = personal.PersonalLabs; Line = personal.Line; Run = personal.Run;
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
        if (source == null && Repository is not null && (!checkedRelease || Missing.Count > 0)) { checkedRelease = true; _ = Refresh(); }
    }
}
