using System.Text.Json;
using System.Text.Json.Nodes;
using StuDev.Data;
using StuDev.Me;
using StuDev.World;

namespace StuDev.Timetable;

/** The desktop app's read-only entry point for the selected personal timetable. */
internal static class NextClassCommand
{
    public static async Task<JsonObject> Read()
    {
        try
        {
            var preferences = Preferences.Load();
            var repo = (await Repository.Open()).Stored;
            var reads = new ScheduleReads();
            var term = await repo.Term();
            var local = new Personal.PlanStore(term.Term).Read();
            var calendar = await reads.Read(ScheduleSource.Calendar, repo.Calendar) ?? new CalendarFile([]);
            var personal = await PersonalLine.Read(repo, preferences, local, preferences.Class, term, await repo.Periods(), calendar, reads);
            if (personal.Line.NextClass(Moment.Now()) is not { } next)
                return State(reads.Missing.Contains(ScheduleSource.Courses) && local.Plan.Courses == null ||
                    reads.Missing.Contains(ScheduleSource.Added) ? "timetable_unavailable" : "no_upcoming_class");
            return new JsonObject {
                ["state"] = "found",
                ["name"] = next.Name,
                ["date"] = Clock.Text(next.Date),
                ["starts_at"] = Clock.Hm(next.Start),
                ["ends_at"] = Clock.Hm(next.End),
                ["room"] = next.Room,
            };
        }
        catch (Exception failure) when (failure is HttpRequestException or IOException or TaskCanceledException or JsonException or NotSupportedException)
        { return State("timetable_unavailable"); }
    }

    private static JsonObject State(string state) => new() { ["state"] = state };
}
