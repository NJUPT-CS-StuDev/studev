// Reminders as Windows notifications, the same as Android's (LessonReminders.kt): lessons, labs and exams a set time
// before they start when lesson reminders are on, and one's own tasks when each was asked to. A notification opens
// StuDev, and a lesson's offers the way to its room. Each is sent once.
using System.Text.Json;
using Microsoft.UI.Dispatching;
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;
using StuDev.Data;
using StuDev.Me;
using StuDev.World;

namespace StuDev;

internal static class Reminders
{
    private const string File = "reminded.json";
    private static readonly HashSet<string> Sent = Storage.Read(File) is { } text ? JsonSerializer.Deserialize(text, DeviceJson.Default.ListString)!.ToHashSet() : [];
    private static DispatcherQueueTimer? timer;

    public static void Start(DispatcherQueue queue)
    {
        AppNotificationManager.Default.NotificationInvoked += (_, e) => queue.TryEnqueue(() =>
        {
            if (e.Arguments.ContainsKey("update")) { Updates.RestartNow(); return; }
            App.Window?.Bring();
            if (e.Arguments.TryGetValue("nav", out var room)) App.Open("map", ("nav", room));
            else App.Open("timetable");
        });
        AppNotificationManager.Default.Register();
        timer = queue.CreateTimer(); timer.Interval = TimeSpan.FromSeconds(30); timer.Tick += (_, _) => Check();
        timer.Start();
        Check();
    }

    /** One notification outside the timetable's own, with one button that hands `argument` back when pressed. */
    public static void Announce(string title, string text, string button, string argument) =>
        AppNotificationManager.Default.Show(new AppNotificationBuilder().AddText(title).AddText(text).AddArgument(argument, "1")
            .AddButton(new AppNotificationButton(button).AddArgument(argument, "1")).BuildNotification());

    private static DateTime At(DateOnly date, int minute) => date.ToDateTime(TimeOnly.MinValue).AddMinutes(minute);

    private static void Check()
    {
        var campus = Campus.Shared;
        var now = CampusDay.Now();
        var plans = new List<Reminder>();
        if (Device.Settings.Reminders && campus.LiveLine is { } line)
        {
            var lead = Math.Clamp(Device.Settings.Lead, 1, 120);
            for (var d = 0; d < 2; d++)
                foreach (var e in line.On(DateOnly.FromDateTime(now).AddDays(d)).Where(e => e.Kind is "class" or "lab" or "exam"))
                    plans.Add(new(e.Id, $"{(e.Kind == "exam" ? "考试" : e.Kind == "lab" ? "实验" : "上课")}还有 {lead} 分钟 · {e.Name}", e.Room, At(e.Date, e.Start).AddMinutes(-lead), At(e.Date, e.Start)));
        }
        plans.AddRange(Reminder.ForTasks(campus.Tasks));
        var changed = false;
        foreach (var plan in plans.Where(p => p.Due(now) && !Sent.Contains(p.Id)))
        {
            var builder = new AppNotificationBuilder().AddText(plan.Title).AddText(plan.Room is not null ? Names.Room(plan.Room) : "打开 StuDev 查看详情");
            if (plan.Room is not null && Names.Placed(plan.Room)) builder.AddButton(new AppNotificationButton($"导航到 {Names.Room(plan.Room)}").AddArgument("nav", plan.Room));
            AppNotificationManager.Default.Show(builder.BuildNotification());
            Sent.Add(plan.Id); changed = true;
        }
        if (!changed) return;
        // Keep deduplication keys only while the corresponding reminders are active.
        var keep = plans.Select(p => p.Id).ToHashSet();
        Sent.RemoveWhere(id => !keep.Contains(id));
        Storage.Write(Storage.PathFor(File), JsonSerializer.Serialize(Sent.ToList(), DeviceJson.Default.ListString));
    }
}
