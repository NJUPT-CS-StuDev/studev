using StuDev.Data;
using StuDev.World;

namespace StuDev.Me;

public sealed record CustomCourse(string Id, string Name, List<int> Days, List<int> Periods, List<int> Weeks, string? Room = null, string? Teacher = null);
public sealed record TimetableEdits(List<string> Hidden, List<string> Added, Dictionary<string, string>? Names = null, List<CustomCourse>? Custom = null);
public sealed record LabChoices(List<string>? Off = null, List<string>? Drop = null, List<string>? Skip = null, List<string>? Classes = null);
public sealed record EventChoice(string? Avoid = null, long? Layer = null);
public sealed record RunWindow(string Start, string End, int Required, List<string> Time)
{
    public static RunWindow Of(MorningRun run) => new(run.Start, run.End, run.Required, run.Time);
}

public sealed record RunSettings(List<string> Days, int Adjust = 0, bool? On = null, RunWindow? Window = null, string? Modified = null)
{
    public static Dictionary<string, RunSettings> Plans(Preferences store) => store.Get("run", StorageJson.Default.DictionaryStringRunSettings) ?? [];
    public RunSettings Scope(MorningRun rule)
    {
        var days = Days.Distinct().Order(StringComparer.Ordinal).Where(day => DateOnly.TryParseExact(day, "yyyy-MM-dd", out _)).ToList();
        int[] words = [Clock.Parse(rule.Start).DayNumber, Clock.Parse(rule.End).DayNumber, Adjust, .. days.Select(day => Clock.Parse(day).DayNumber)];
        if (Core.RunScope(words, words.Length) != 1) throw new InvalidDataException("早锻炼学期有误。");
        return this with { Days = days.Where((_, i) => words[3 + i] != 0).ToList(), Adjust = words[2] };
    }

    public static void Update(Preferences store, string term, MorningRun rule, Func<RunSettings, RunSettings> change)
    {
        var plans = Plans(store);
        var before = plans.GetValueOrDefault(term) ?? new([]);
        var next = change(before.Scope(rule) with { On = true, Window = RunWindow.Of(rule) });
        var outside = before.Days.Where(day => string.CompareOrdinal(day, rule.Start) < 0 || string.CompareOrdinal(day, rule.End) > 0);
        plans[term] = next with { Days = outside.Concat(next.Days).Distinct().Order(StringComparer.Ordinal).ToList(),
            Adjust = Math.Clamp(next.Adjust, -200, 200), Modified = Preferences.Stamp() };
        store.Set("run", plans, StorageJson.Default.DictionaryStringRunSettings);
    }
}
public sealed record ManagedCourse(List<TeachingMeeting> Meetings, string Source, bool Hidden)
{
    public string Id => Meetings[0].TeachingClass.Id;
}

public static class Choices
{
    /** A course manager shows the same public teaching groups, including hidden ones, alongside one's own courses. */
    public static List<ManagedCourse> ManagedCourses(List<TeachingMeeting> own, List<TeachingMeeting> chosen, TimetableEdits edits)
    {
        var ownIds = own.Select(m => m.Id).ToHashSet();
        List<ManagedCourse> Group(IEnumerable<TeachingMeeting> meetings, string source) => meetings.GroupBy(m => m.TeachingClass.Id)
            .Select(g => new ManagedCourse(g.OrderBy(m => m.Weekday).ThenBy(m => m.Periods[0]).ToList(), source, source == "class" && edits.Hidden.Contains(g.Key))).ToList();
        return [.. Group(own, "class"), .. Group(chosen.Where(m => edits.Added.Contains(m.TeachingClass.Id) && !ownIds.Contains(m.Id)), "added"), .. Group((edits.Custom ?? []).SelectMany(CustomMeetings), "custom")];
    }
    public static void Restore(Preferences prefs, string term, string id) => Edit(prefs, term, e => e with { Hidden = e.Hidden.Where(h => h != id).ToList() });
    public static void Add(Preferences prefs, string term, List<TeachingMeeting> rows)
    {
        var id = rows[0].TeachingClass.Id;
        Edit(prefs, term, e => e with { Added = e.Added.Append(id).Distinct().ToList(), Hidden = e.Hidden.Where(hidden => hidden != id).ToList() }, rows);
    }
    public static void SaveCustom(Preferences prefs, string term, CustomCourse course) => Edit(prefs, term, e => e with { Custom = [.. (e.Custom ?? []).Where(c => c.Id != course.Id), course] });
    /** Changes one term's edits of the timetable: what is hidden, added, renamed, one's own courses. */
    public static void Edit(Preferences prefs, string term, Func<TimetableEdits, TimetableEdits> change, List<TeachingMeeting>? selected = null)
    {
        var all = prefs.Get("timetable", Data.StorageJson.Default.DictionaryStringTimetableEdits) ?? new();
        var before = all.GetValueOrDefault(term) ?? new([], []);
        all[term] = change(before);
        if (selected != null || !all[term].Added.SequenceEqual(before.Added))
            SelectedCourses.Read(prefs.Owner, term, all[term].Added, selected ?? []);
        prefs.Set("timetable", all, Data.StorageJson.Default.DictionaryStringTimetableEdits);
    }
    /** Hides a course from one's timetable, or takes back one added; one's own course is deleted. */
    public static void Hide(Preferences prefs, string term, string id) => Edit(prefs, term, edits => id.StartsWith("custom:")
        ? edits with { Custom = (edits.Custom ?? []).Where(c => $"custom:{c.Id}" != id).ToList() }
        : edits.Added.Contains(id) ? edits with { Added = edits.Added.Where(a => a != id).ToList() } : edits with { Hidden = [.. edits.Hidden, id] });
    public static void Rename(Preferences prefs, string term, string identity, string? name) => Edit(prefs, term, edits =>
    {
        var names = new Dictionary<string, string>(edits.Names ?? new());
        if (name is null) names.Remove(identity); else names[identity] = name;
        return edits with { Names = names.Count > 0 ? names : null };
    });
    /** Leaves out one lab (skip, by its id) or one lab course (drop, by its course key). */
    public static void LeaveLab(Preferences prefs, string key, string value)
    {
        var labs = prefs.Get("labs", Data.StorageJson.Default.LabChoices) ?? new();
        labs = key == "skip" ? labs with { Skip = [.. (labs.Skip ?? []).Append(value).Distinct()] } : labs with { Drop = [.. (labs.Drop ?? []).Append(value).Distinct()] };
        prefs.Set("labs", labs, Data.StorageJson.Default.LabChoices);
    }
    /// Takes exams away from one's own line (false) or brings them back (true).
    public static void ExamChoices(Preferences prefs, string term, string klass, Dictionary<string, bool> choices)
    {
        var all = prefs.Get("examAttendance", Data.StorageJson.Default.DictionaryStringDictionaryStringBoolean) ?? new();
        var mine = all.GetValueOrDefault($"{term}:{klass}") ?? new();
        foreach (var (exam, attending) in choices) mine[exam] = attending;
        all[$"{term}:{klass}"] = mine;
        prefs.Set("examAttendance", all, Data.StorageJson.Default.DictionaryStringDictionaryStringBoolean);
    }
    public static TimetableEdits Edits(Preferences prefs, string term) => prefs.Get("timetable", Data.StorageJson.Default.DictionaryStringTimetableEdits)?.GetValueOrDefault(term) ?? new([], []);
    public static string LabSheet(Lab lab)
    {
        var file = System.Text.RegularExpressions.Regex.Replace(lab.Source, @"\.[a-z]+$", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        file = System.Text.RegularExpressions.Regex.Replace(file, @"^\d{4}-\d{2}-\d{2}-", "");
        return System.Text.RegularExpressions.Regex.Replace(file, @"\d{4}-\d{4}学年第[一二]学期", "").Replace("-学生用表", "");
    }
    public static string LabSource(Lab lab)
    {
        var title = LabSheet(lab);
        return lab.Source.Length >= 10 && DateOnly.TryParseExact(lab.Source[..10], "yyyy-MM-dd", out var date)
            ? $"{title} · {date:yyyy年M月d日}" : title;
    }
    public static string LabCourse(Lab lab) => $"{LabSheet(lab)}:{System.Text.RegularExpressions.Regex.Replace(lab.Course.Name.Normalize(System.Text.NormalizationForm.FormKC).Trim().ToLowerInvariant(), @"\s+", " ")}";
    public static List<Lab> Labs(IEnumerable<Lab> labs, LabChoices? choices) => labs.Where(l =>
        choices?.Off?.Contains(LabSheet(l)) != true && choices?.Drop?.Contains(LabCourse(l)) != true && choices?.Skip?.Contains(l.Id) != true).ToList();
    public static string PreferenceKey(LineEvent e, string term, bool series = false)
    {
        if (e.Task is not null) return $"task:{e.Id}";
        var id = e.Id;
        if (series)
        {
            var code = e.Meeting?.Course.Code ?? e.Lab?.Course.Code ?? e.Exam?.Course.Code;
            var name = e.Meeting?.Course.Name ?? e.Lab?.Course.Name ?? e.Exam?.Course.Name;
            id = e.Lab is { } lab ? LabCourse(lab) : !string.IsNullOrWhiteSpace(code) ? code.Trim().ToUpperInvariant() : e.Meeting?.TeachingClass.Id ?? name?.Trim() ?? e.Kind;
        }
        return $"{term}:{e.Kind}:{(series ? "course:" : "")}{id}";
    }
    public static string DefaultAvoid(LineEvent e) => e.Task?.Done is not null ? "allow" : e.Kind is "exam" or "task" ? "must" : "prefer";

    public static void Change(LineEvent e, string term, Dictionary<string, EventChoice> saved, bool series, Func<EventChoice, EventChoice> edit)
    {
        void Write(string key, EventChoice next)
        {
            if (next.Avoid is null && next.Layer is null) saved.Remove(key);
            else saved[key] = next;
        }
        var target = PreferenceKey(e, term, series);
        Write(target, edit(saved.GetValueOrDefault(target) ?? new()));
        var own = PreferenceKey(e, term);
        if (series && own != target && saved.TryGetValue(own, out var single)) Write(own, single with { Avoid = null });
    }

    public static EventChoice Preference(LineEvent e, string term, Dictionary<string, EventChoice>? preferences)
    {
        var series = preferences?.GetValueOrDefault(PreferenceKey(e, term, true));
        var own = preferences?.GetValueOrDefault(PreferenceKey(e, term));
        return new(own?.Avoid ?? series?.Avoid ?? DefaultAvoid(e), own?.Layer ?? 0);
    }
    public static List<TeachingMeeting> CustomMeetings(CustomCourse course) => course.Days.Select(day => new TeachingMeeting(
        $"custom:{course.Id}:{day}", new(null, course.Name, null, null, null, null, null, null, null),
        course.Teacher is { } teacher ? [new(teacher, teacher, null, null, course.Weeks)] : [], new($"custom:{course.Id}", null, null, null, null),
        null, course.Room, course.Room, day, course.Periods, course.Weeks, null, [], "event", "meeting")).ToList();
}
