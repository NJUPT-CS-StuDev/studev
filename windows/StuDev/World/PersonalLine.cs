using StuDev.Data;
using StuDev.Me;
using StuDev.Timetable.Personal;

namespace StuDev.World;

/** The selected class and personal course changes form the same line in the app and for local queries. */
public sealed record PersonalLine(CampusLine Line, List<TeachingMeeting> BaseMeetings, List<Lab> ClassLabs, List<Lab> PersonalLabs, MorningRun Run, Selection Selected, MorningRun? Notice, string? RunLink)
{
    public static async Task<PersonalLine> Read(Repository repo, Preferences preferences, LocalPlan local, string? klass, TeachingTerm term, List<TeachingPeriod> periods, CalendarFile calendar, ScheduleReads reads)
    {
        var owner = preferences.Owner;
        var schedule = klass == null ? Task.FromResult<ClassSchedule?>(null) : reads.Read(ScheduleSource.Courses, () => repo.Schedule(klass));
        var exams = klass == null ? Task.FromResult<List<Exam>?>([]) : reads.Read(ScheduleSource.Exams, () => repo.Exams(klass));
        var labs = klass == null ? Task.FromResult<List<Lab>?>([]) : reads.Read(ScheduleSource.Labs, () => repo.Labs(klass));
        var runs = reads.Read(ScheduleSource.Runs, repo.Runs);
        var projected = Reader.Project(repo, local.Plan, reads, local.Plan.Exams?.Added is { Count: > 0 } ? await exams : null);
        await Task.WhenAll(schedule, exams, labs, runs, projected);
        var rows = projected.Result;
        var basis = local.Plan.Courses == null ? schedule.Result?.Meetings ?? [] : rows.Meetings;
        var classLabs = labs.Result ?? [];
        var reference = exams.Result ?? [];
        var edits = Choices.Edits(preferences, term.Term);
        var facts = edits.Added.Count > 0 ? await reads.Read(ScheduleSource.CourseLinks, repo.Meetings) ?? [] : [];
        if (preferences.Owner != owner) throw new TaskCanceledException();
        var picked = SelectedCourses.Read(owner, term.Term, edits.Added, facts, reads);
        var chosen = basis.Concat(picked).DistinctBy(m => m.Id).ToList();
        var uncut = chosen.Where(m => !edits.Hidden.Contains(m.TeachingClass.Id)).Concat((edits.Custom ?? []).SelectMany(Choices.CustomMeetings)).ToList();
        var labChoices = preferences.Get("labs", StorageJson.Default.LabChoices);
        var personalLabs = classLabs.Concat(labChoices?.Classes is { Count: > 0 } extra
            ? (await reads.Read(ScheduleSource.Labs, repo.AllLabs) ?? []).Where(l => l.Classes.Any(extra.Contains)) : []).DistinctBy(l => l.Id).OrderBy(l => l.Date).ThenBy(l => l.Start).ToList();
        var selected = new Selection(local, rows, uncut, reference);
        var candidates = selected.Candidates;
        var examChoices = preferences.Get("examAttendance", StorageJson.Default.DictionaryStringDictionaryStringBoolean)?.GetValueOrDefault($"{term.Term}:{klass}") ?? [];
        var (attendingExams, skippedExams) = ExamAttendance.Partition(candidates, examChoices);
        var notice = runs.Result?.GetValueOrDefault(term.Term);
        var saved = RunSettings.Plans(preferences).GetValueOrDefault(term.Term) ?? new([]);
        var runRule = Mornings.Rule(term, calendar.Terms, notice, saved.Window);
        var run = saved.Scope(runRule);
        var grade = int.TryParse(schedule.Result?.Klass?.Grade, out var year) ? term.Year - year + 1 : 0;
        var line = new CampusLine(term, periods, End.Finish(term, uncut, local.Plan.Last), Choices.Labs(personalLabs, labChoices), attendingExams, CampusLine.HolidaysOf(calendar.Terms), calendar.Guide)
        {
            CourseMeetings = chosen.Concat(uncut).DistinctBy(m => m.Id).ToList(),
            SkippedExams = skippedExams,
            CourseNames = edits.Names,
            Preferences = preferences.Get("events", StorageJson.Default.DictionaryStringEventChoice),
            HiddenLayers = preferences.Get("hiddenLayers", StorageJson.Default.ListString) ?? [],
            Order = preferences.Get("layers", StorageJson.Default.ListString) is { } order && order.Count == CampusLine.LayerOrder.Length && CampusLine.LayerOrder.All(order.Contains) ? order : CampusLine.LayerOrder,
            Run = (run.On ?? (run.Days.Count > 0 || runRule.Source.Length > 0 && grade is 1 or 2)) ? runRule : null,
            RunDays = run.Days,
            RunAdjust = run.Adjust,
        };
        return new(line, basis, classLabs, personalLabs, runRule, selected, notice, grade >= 3 ? notice?.Makeup?.Source ?? notice?.Source : notice?.Source);
    }
}
