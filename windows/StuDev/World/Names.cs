using System.Text.RegularExpressions;

namespace StuDev.World;

public static partial class Names
{
    [GeneratedRegex("[（(].*?[)）]")] private static partial Regex Brackets();
    [GeneratedRegex("^[^/:]*[/:]")] private static partial Regex Campus();
    public static string Course(string name) { var plain = Brackets().Replace(name, "").Trim(); return plain.Length > 0 ? plain : name.Trim(); }
    public static string CourseShort(string name) => Copy.CourseShort(Course(name));
    public static string Room(string? room) => Campus().Replace(room ?? "", "", 1).Replace('/', ' ');
    /** A room said short on a tight tile: 教4 101 becomes 4 101. */
    public static string RoomShort(string? room) { var label = Room(room); return label.StartsWith('教') ? label[1..] : label; }
    public static string CompactPlace(string place) => Regex.Replace(Regex.Replace(place, @"^([^\d\s/-]+)[-\s]+(?=\d)", "$1"), @"\d+(?:/\d+){2,}", rooms => $"{rooms.Value.Split('/')[0]}等{rooms.Value.Split('/').Length}间");
    /** A room with a timetable of its own: a building and a room, or a campus and a place. */
    public static bool IsRoom(string? room) => Rooms.Link(room) != 0;
    /** A slash means the map has it. */
    public static bool Placed(string? room) => Rooms.Link(room) == 2;
}
