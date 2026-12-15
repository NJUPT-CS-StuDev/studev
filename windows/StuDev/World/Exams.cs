using StuDev.Data;

namespace StuDev.World;

/** Exam dates, official history and per-class changes. */
public static class Exams
{
    public static (List<Exam> Upcoming, List<Exam> Ended, int Next) Agenda(IReadOnlyList<Exam> exams, Moment now)
    {
        var input = new int[2 + 3 * exams.Count];
        input[0] = now.Min;
        for (var i = 0; i < exams.Count; i++) {
            input[2 + i * 3] = Clock.Parse(exams[i].Date).DayNumber - now.Date.DayNumber;
            input[3 + i * 3] = Clock.Minutes(exams[i].Start);
            input[4 + i * 3] = Clock.Minutes(exams[i].End);
        }
        if (Core.ExamAgenda(input, input.Length) != 1) throw new InvalidDataException("考试时间不完整");
        var order = input.Skip(2).Take(exams.Count).Select(i => exams[i]).ToList();
        return (order[..input[0]], order[input[0]..], input[1]);
    }
    public static string Place(Exam exam) => exam.Room is not null ? Names.Room(exam.Room) : WrittenPlace(null, exam.Location);
    public static string WrittenPlace(string? campus, string location) =>
        (string.IsNullOrWhiteSpace(campus) ? "" : campus + " ") + (string.IsNullOrWhiteSpace(location) ? Copy.Schedule("examPlacePending") : location);
    public sealed record Version(string Id, string? Observed, string Published, bool Baseline, List<ExamSource> Files, List<ExamChange> Changes);
    public static List<Version> History(ExamRecord record) => record.History.Select(version => new Version(version.Id, version.Observed, version.Published, version.Baseline, version.Files, record.Changes.Where(change => change.Version == version.Id).ToList())).Reverse().ToList();
    public static IEnumerable<List<Version>> HistoryGroups(List<Version> versions)
    {
        if (versions.Count == 0) yield break;
        var spans = versions.Select(v => v.Baseline || v.Changes.Count > 0 ? 1 : 0).ToArray();
        if (Core.History(spans, spans.Length) != 1) throw new InvalidDataException("考表记录不完整");
        for (int i = 0; i < spans.Length; i += spans[i]) yield return versions.GetRange(i, spans[i]);
    }
    public static string Impact(bool baseline, List<ExamChange> changes) => baseline ? "首次记录" : changes.Count > 0 ? $"本班 {changes.Count} 门考试有变动" : Copy.Schedule("classUnchanged");
    public static string Time(string value)
    {
        if (value.Length == 10) return Clock.DateLabel(Clock.Parse(value));
        var local = CampusDay.At(DateTimeOffset.Parse(value, System.Globalization.CultureInfo.InvariantCulture));
        return $"{local.Month}月{local.Day}日 {local:HH:mm}";
    }
    // Every version is named the same way, by the office's publication; when it was first seen is a second line.
    public static string VersionTime(ExamVersion version) => $"{Time(version.Published)} 官方发布";
    public static string VersionTime(Version version) => $"{Time(version.Published)} 官方发布";
    public static string? VersionSeen(Version version) => version.Observed is { } at ? $"{Time(at)} 收录" : null;
    public static string FileName(string file) => System.Text.RegularExpressions.Regex.Replace(file, @"^\d{4}-\d{2}-\d{2}-", "");
    public static List<ExamChange> ChangesOf(ExamRecord? record, Exam exam) => record?.Changes.Where(change => change.Change != "removed" && (change.Course.Code ?? change.Course.Name) == (exam.Course.Code ?? exam.Course.Name) && (change.After?.Any(slot => slot.Date == exam.Date && slot.Start == exam.Start) ?? false)).ToList() ?? [];
    private static readonly (string Label, Func<ExamSlot, string?> Read)[] Fields = [
        ("时间", slot => $"{slot.Date} {slot.Start}–{slot.End}"), ("地点", slot => slot.Location), ("校区", slot => slot.Campus), ("老师", slot => slot.Teacher), ("人数", slot => slot.Students?.ToString()), ("备注", slot => slot.Note),
    ];
    private static string SlotText(List<ExamSlot>? slots, Func<ExamSlot, string?> read) => slots is { Count: > 0 } ? string.Join("、", slots.Select(slot => read(slot) is { Length: > 0 } value ? value : "未填写").Distinct()) : "未填写";
    public static List<string> ChangeLines(ExamChange change) => change.Change switch {
        "changed" => Fields.Select(field => (field.Label, Before: SlotText(change.Before, field.Read), After: SlotText(change.After, field.Read))).Where(field => field.Before != field.After).Select(field => $"{field.Label}：{field.Before} → {field.After}").ToList(),
        "added" => [$"{SlotText(change.After, Fields[0].Read)} · {SlotText(change.After, Fields[1].Read)}"],
        _ => [$"原定 {SlotText(change.Before, Fields[0].Read)}"],
    };
    public static string ChangeName(string value) => value switch { "added" => "新增", "changed" => "调整", _ => "已移除" };
}
