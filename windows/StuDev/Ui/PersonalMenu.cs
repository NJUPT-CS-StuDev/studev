using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Automation;

namespace StuDev.Ui;

internal static class PersonalMenu
{
    internal static readonly JsonElement Tree = Copy.Load("navigation");

    internal sealed record Item(Action Open, string? Note = null, string? Detail = null, bool? Checked = null);

    public static void Append(StackPanel page, string section, Dictionary<string, Item?> actions)
    {
        foreach (var group in Tree.GetProperty(section).EnumerateArray())
        {
            var rows = new StackPanel { Padding = new Thickness(0, 5, 0, 5) };
            foreach (var node in group.EnumerateArray())
            {
                if (!actions.TryGetValue(node[0].GetString()!, out var entry) || entry is null) continue;
                var line = new Grid { ColumnSpacing = 12 };
                line.ColumnDefinitions.Add(new ColumnDefinition());
                line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                var words = Kit.Column(2, Kit.Text(node[1].GetString()!, Role.Label, wrap: true));
                if (entry.Note != null) words.Children.Add(Kit.Text(entry.Note, Role.Caption, "muted", wrap: true));
                line.Children.Add(words);
                if (entry.Checked is { } on)
                {
                    var toggle = Kit.Switch(on, _ => entry.Open(), node[1].GetString()!);
                    toggle.VerticalAlignment = VerticalAlignment.Center;
                    Grid.SetColumn(toggle, 1); line.Children.Add(toggle);
                }
                else if (entry.Detail != null)
                {
                    var tail = Kit.Text(entry.Detail, Role.Caption, "muted", wrap: true);
                    tail.MaxWidth = 128;
                    tail.VerticalAlignment = VerticalAlignment.Center;
                    Grid.SetColumn(tail, 1); line.Children.Add(tail);
                }
                var row = Kit.Row("", line, entry.Checked.HasValue ? null : entry.Open);
                AutomationProperties.SetAutomationId(row, $"menu:{section}:{node[0].GetString()}");
                rows.Children.Add(row);
            }
            if (rows.Children.Count != 0) page.Children.Add(rows);
        }
    }
}
