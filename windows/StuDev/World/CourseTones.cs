using StuDev.Data;
using static StuDev.World.CourseIdentity;
namespace StuDev.World;

public static class CourseTones
{
    public static Dictionary<string, int> Of(CampusLine source)
    {
        var line = source.Full;
        var days = new SortedDictionary<string, int>(StringComparer.Ordinal);
        void Add(string id, int weekday) => days[id] = days.GetValueOrDefault(id) | (1 << (weekday - 1));
        foreach (var m in line.Meetings) Add(Key(m.Course.Code, m.Course.Name), m.Weekday);
        foreach (var lab in line.Labs) Add(Linked(lab, line.CourseMeetings), lab.Weekday);
        if (days.Count == 0) return [];
        var ids = days.Keys.ToArray();
        var words = new int[ids.Length * 2];
        for (var i = 0; i < ids.Length; i++) words[2 * i] = days[ids[i]];
        if (Core.Tones(words, words.Length) != 1) throw new InvalidDataException("课程的上课日期有误。");
        var tones = new Dictionary<string, int>(ids.Length);
        for (var i = 0; i < words.Length; i += 2) tones[ids[words[i]]] = words[i + 1];
        return tones;
    }

    public static int? ToneOf(LineEvent e, Dictionary<string, int> tones, List<TeachingMeeting> meetings) =>
        e.Meeting is { } m ? tones.GetValueOrDefault(Key(m.Course.Code, m.Course.Name)) : e.Lab is { } l ? tones.GetValueOrDefault(Linked(l, meetings)) : null;
}
