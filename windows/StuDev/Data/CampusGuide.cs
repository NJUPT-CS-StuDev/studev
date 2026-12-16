using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace StuDev.Data;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SchoolLink(string Label, string Url);

/** Campus guidance and its links belong to one published academic year. */
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CampusGuide(
    SchoolLink Registrar, SchoolLink Bulletin, Dictionary<string, string[]> Notices,
    string Title, string Check, string Personal, string Official, string Assistant, string Missing, string Review, string Related,
    string[] Exams, string[] Courses, Dictionary<string, string> ShortCourses)
{
    internal static bool Text(string? value) => !string.IsNullOrWhiteSpace(value)
        && !Regex.IsMatch(value, @"[\p{Cc}\p{Zl}\p{Zp}]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]");

    internal bool Valid()
    {
        static bool Link(SchoolLink? link) => link?.Url is { } url && Text(url) && Text(link.Label)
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
