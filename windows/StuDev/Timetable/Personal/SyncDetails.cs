using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;
using static StuDev.Copy;

namespace StuDev.Timetable.Personal;

internal static class SyncDetails
{
    private static TextBlock Note(string text) => Kit.Text(text, Role.Label, "muted", wrap: true);

    internal static void Append(StackPanel body, LocalPlan local)
    {
        if (local.Owner.Length == 0 || App.Syncing is not { } controller)
        {
            body.Children.Add(Note(Sync("guest")));
            body.Children.Add(Kit.TextAction(Sync("login"), () => SignIn.Show(PersonalSheet.Open)));
            return;
        }
        var status = Kit.Column(8);
        var options = Kit.Column(10);
        body.Children.Add(ProfileMenu.Switched(Sync("toggle"), null, controller.Enabled, on => controller.Toggle(local.Owner, on)));
        body.Children.Add(status);
        var more = Kit.Column(10);
        options.Visibility = Visibility.Collapsed;
        more.Children.Add(Kit.Disclosure(Sync("options"), false, open =>
            options.Visibility = open ? Visibility.Visible : Visibility.Collapsed));
        more.Children.Add(options);
        body.Children.Add(more);
        status.Loaded += (_, _) => { controller.Changed += Refresh; Refresh(); };
        status.Unloaded += (_, _) => controller.Changed -= Refresh;

        void Refresh()
        {
            status.Children.Clear();
            options.Children.Clear();
            more.Visibility = controller.Enabled ? Visibility.Visible : Visibility.Collapsed;
            if (Account.Shared.User?.Id != local.Owner) { App.Window?.Close(); return; }
            if (!controller.Enabled)
            {
                status.Children.Add(Note(Sync("scope") + Sync("files")));
                return;
            }
            status.Children.Add(Kit.Text(Sync(controller.Status), Role.Body, bold: true));
            if (controller.Activity is { } change)
            {
                var actions = change["actions"]!.AsArray().Select(key => Sync(key!.GetValue<string>()));
                status.Children.Add(Note(Sync("latest") + " · " + PersonalSheet.When(change["at"]!.GetValue<string>())));
                var device = change["client"] is { } client ? Sync(client.GetValue<string>()) + " · " : "";
                status.Children.Add(Note(device + string.Join("，", actions)));
            }
            if (controller.Status == "error")
            {
                status.Children.Add(Note(Sync("failed")));
                status.Children.Add(Kit.TextAction(Sync("retry"), () => _ = controller.Run()));
            }
            var current = Campus.Shared.Selected?.Local;
            if (current == null || current.Owner != local.Owner) return;
            static string Label(string id) => id.EndsWith("-1") ? "第一学期" : "第二学期";
            if (controller.Status == "conflict" && controller.Conflict is { Remote.Conflicts: { } fields } dispute)
            {
                var selected = Label(dispute.Term) + " · ";
                status.Children.Add(Note(selected + Sync("mismatch")));
                Compare(status, Sync("thisDevice"), dispute.Local.Plan, fields);
                Compare(status, Sync("other"), dispute.Remote.Plan ?? new(), fields);
                foreach (var mine in new[] { true, false })
                {
                    var label = Sync(mine ? "mine" : "theirs");
                    status.Children.Add(Kit.TextAction(label, () => PersonalSheet.Confirm(selected + label + "？", Sync("resolveBody"),
                        () => { App.Window?.Close(); _ = controller.Run(dispute, mine); })));
                }
            }
            options.Children.Add(Note(Sync("scope") + Sync("files")));
            options.Children.Add(Note(Sync("stopped")));
            if (current.Revision > 0 && !current.Plan.Empty && controller.Status == "ok" && Campus.Shared.Term?.Term is { } id)
            {
                string Selected(string key) => Sync(key).Replace("{term}", Label(id));
                options.Children.Add(Kit.TextAction(Selected("clearCloud"), () => PersonalSheet.Confirm(Selected("clearTitle"), Sync("clearBody"),
                    () => { App.Window?.Close(); _ = controller.Run(remove: id, before: current); }), colour: "danger"));
            }
        }
    }

    private static void Compare(StackPanel body, string title, Plan plan, List<string> fields)
    {
        body.Children.Add(Kit.Text(title, Role.Body, bold: true));
        foreach (var field in fields)
        {
            body.Children.Add(Kit.Text(field switch { "last" => "提前结课", "exams" => "考试安排", "labs" => "实验安排", _ => "个人课表" }, Role.Label));
            var items = field == "last" ? (plan.Last ?? []).Values.Select(x => $"{x.Name} · {x.Date} 第 {x.Period} 节")
                : field == "labs" ? (plan.Labs?.Rows ?? []).Select(x => $"{x.Date} · {x.Start} · {x.Course.Name} · {x.Project} · {x.Location}")
                : PersonalSheet.Labels(plan, field == "exams");
            foreach (var value in items.DefaultIfEmpty(Sync("empty"))) body.Children.Add(Note(value));
            if (field == "exams" && plan.Exams?.Skip is { Count: > 0 } skip) body.Children.Add(Note($"不参加 {skip.Count} 场"));
        }
    }
}
