using System.Text.Json;
using System.Text.RegularExpressions;

namespace StuDev.Data;

public sealed record SchoolLink(string Label, string Url);

/** A guide belongs to one snapshot. A published edition replaces the entire offline seed. */
public sealed record CampusGuide(
    SchoolLink Registrar, SchoolLink Bulletin, Dictionary<string, string[]> Notices,
    string Title, string Check, string Personal, string Official, string Assistant, string Missing, string Review, string Related,
    string[] Exams, string[] Courses, Dictionary<string, string> ShortCourses)
{
    private static readonly Lazy<CampusGuide> Seed = new(() =>
    {
        var file = Path.Combine(AppContext.BaseDirectory, "campus", "guide.json");
        return JsonSerializer.Deserialize(File.ReadAllBytes(file), FactsJson.Default.CampusGuide) is { } guide && guide.Valid()
            ? guide : throw new InvalidDataException("校园指引无法读取");
    });
    public static CampusGuide Bundled => Seed.Value;

    internal bool Valid()
    {
        static bool Text(string? value) => !string.IsNullOrWhiteSpace(value) && !value.Contains('\n') && !value.Contains('\r');
        static bool Link(SchoolLink? link) => link?.Url is { } url && Text(link.Label)
            && Regex.IsMatch(url, @"\Ahttps?://(?:[a-z0-9-]+\.)*njupt\.edu\.cn/[^\s\\]*\z");
        static bool Lines(string[]? lines) => lines is { Length: > 0 } && lines.All(Text);
        static bool Term(string id) => Regex.IsMatch(id, @"\A[0-9]{4}-[0-9]{4}-[12]\z")
            && int.Parse(id[..4]) + 1 == int.Parse(id[5..9]);
        return Link(Registrar) && Link(Bulletin)
            && new[] { Title, Check, Personal, Official, Assistant, Missing, Review, Related }.All(Text)
            && Lines(Exams) && Lines(Courses)
            && ShortCourses != null && ShortCourses.All(entry => Text(entry.Key) && Text(entry.Value))
            && Notices != null && Notices.All(entry => Term(entry.Key) && Lines(entry.Value));
    }

    /** Unrelated school data updates leave the disclosure as the reader last set it. */
    public string? Edition(string term, bool personal = false) => !personal && Notices.TryGetValue(term, out var lines)
        ? Title + "\n" + string.Join('\n', lines) : null;
}
