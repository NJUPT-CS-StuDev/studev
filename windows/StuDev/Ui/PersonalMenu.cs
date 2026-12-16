using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Ui;

internal static class PersonalMenu
{
    internal sealed record Destination(string Key, string Label, string Icon);
    internal sealed record Item(Action Open, string? Note = null, string? Detail = null, bool? Checked = null);

    private static readonly Dictionary<string, Destination[][]> Sections = Copy.Load("navigation").EnumerateObject()
        .ToDictionary(section => section.Name, section => section.Value.EnumerateArray()
            .Select(group => group.EnumerateArray().Select(node =>
                new Destination(node[0].GetString()!, node[1].GetString()!, node[2].GetString()!)).ToArray()).ToArray());
    internal static Destination[][] Groups(string section) => Sections[section];
    internal static Destination Find(string section, string key) => Groups(section).SelectMany(group => group).Single(node => node.Key == key);

    public static void Append(StackPanel page, string section, Dictionary<string, Item?> actions)
    {
        foreach (var group in Groups(section))
        {
            var rows = new StackPanel { Padding = new Thickness(0, Paint.Number("space", "xs"), 0, Paint.Number("space", "xs")) };
            foreach (var (key, label, icon) in group)
            {
                if (!actions.TryGetValue(key, out var entry) || entry is null) continue;
                var toggle = entry.Checked is { } on ? Kit.Switch(on, _ => entry.Open(), label) : null;
                var value = entry.Detail == null ? null : Kit.Text(entry.Detail, Role.Caption, "muted", wrap: true);
                if (value != null) value.MaxWidth = 116;
                var row = Kit.ListRow(label, entry.Note, leading: Kit.LineIcon(icon), trailing: toggle, value: value,
                    open: toggle == null ? entry.Open : null, actionLabel: label);
                var command = row.Command ?? toggle!;
                AutomationProperties.SetAutomationId(command, $"menu:{section}:{key}");
                AutomationProperties.SetHelpText(command, string.Join(" · ", new[] { entry.Note, entry.Detail }.Where(s => !string.IsNullOrEmpty(s))));
                rows.Children.Add(row);
            }
            if (rows.Children.Count > 0) page.Children.Add(rows);
        }
    }
}
