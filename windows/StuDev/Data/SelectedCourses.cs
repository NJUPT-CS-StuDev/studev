using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace StuDev.Data;

/** The choice syncs as a group id. The meetings last seen for that public
 * group remain on this device, scoped to the person and the semester. */
internal static class SelectedCourses
{
    internal static List<TeachingMeeting> Read(string owner, string term, List<string> added, List<TeachingMeeting> live, ScheduleReads? reads = null)
    {
        var path = Storage.AccountFile(Path.Combine("selected", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(term))) + ".json"), owner);
        var wanted = added.ToHashSet();
        var rows = wanted.Count == 0 ? [] : live.Where(m => wanted.Contains(m.TeachingClass.Id)).ToList();
        wanted.ExceptWith(rows.Select(m => m.TeachingClass.Id));
        var before = File.Exists(path) ? File.ReadAllText(path) : null;
        if (wanted.Count > 0 && before != null)
        {
            try
            {
                var saved = JsonSerializer.Deserialize(before, FactsJson.Default.ListTeachingMeeting);
                if (saved != null && ScheduleReads.Valid(saved))
                    rows.AddRange(saved.Where(m => wanted.Contains(m.TeachingClass.Id)));
            }
            catch (JsonException) { }
        }
        if (reads != null && wanted.Count > 0)
        {
            wanted.ExceptWith(rows.Select(m => m.TeachingClass.Id));
            reads.Unavailable(wanted.Count > 0 ? ScheduleSource.Added : ScheduleSource.Saved);
        }
        if (rows.Count > 0)
        {
            var next = JsonSerializer.Serialize(rows, FactsJson.Default.ListTeachingMeeting);
            if (before != next) Storage.Write(path, next);
        }
        else if (before != null) File.Delete(path);
        return rows;
    }
}
