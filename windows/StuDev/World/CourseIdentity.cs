using StuDev.Data;
namespace StuDev.World;

public static class CourseIdentity
{
    // The contract uses ECMAScript whitespace (including BOM, excluding control separators) and full upper casing.
    private const string Whitespace = @"[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]";
    private static string Trim(string text) => System.Text.RegularExpressions.Regex.Replace(text, $"^{Whitespace}+|{Whitespace}+$", "");
    public static string Key(string? code, string name) => code is not null && Trim(code).Length > 0
        ? Trim(code).Replace("ß", "SS").ToUpperInvariant() : System.Text.RegularExpressions.Regex.Replace(Trim(name), Whitespace + "+", " ");
    public static bool Same(string? leftCode, string leftName, string? rightCode, string rightName) =>
        Key(leftCode, leftName) == Key(rightCode, rightName) || string.Equals(Names.Course(leftName), Names.Course(rightName), StringComparison.OrdinalIgnoreCase);

    public static string Linked(string? code, string name, List<TeachingMeeting> meetings) =>
        meetings.FirstOrDefault(m => Same(code, name, m.Course.Code, m.Course.Name)) is { } match
            ? Key(match.Course.Code, match.Course.Name) : Key(code, name);

    public static string Linked(Lab lab, List<TeachingMeeting> meetings) => Linked(lab.Course.Code, lab.Course.Name, meetings);
}
