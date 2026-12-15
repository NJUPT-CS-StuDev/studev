using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.Me;

public sealed record PrimaryTabs(List<string> Order, List<string> Hidden)
{
    private static readonly (string Key, string Label)[][] Groups = PersonalMenu.Tree.GetProperty("primary").EnumerateArray()
        .Select(group => group.EnumerateArray().Select(node => (node[0].GetString()!, node[1].GetString()!)).ToArray()).ToArray();
    private static readonly Dictionary<string, string> Labels = Groups.SelectMany(x => x).ToDictionary(p => p.Key, p => p.Label);
    private static readonly List<string> Defaults = Groups.Skip(1).SelectMany(x => x).Select(p => p.Key).ToList();
    private static readonly List<string> Optional = Groups.Last().Select(p => p.Key).ToList();
    private static PrimaryTabs Current => Device.Settings.Navigation ?? new(Defaults, Optional);

    internal static IEnumerable<(string Key, string Label)> Visible()
    {
        var (order, hidden) = Current;
        return Groups.First().Concat(order.Where(Defaults.Contains).Concat(Defaults).Except(hidden).Select(key => (key, Labels[key])));
    }

    internal static void Edit(StackPanel page)
    {
        page.Children.Add(Kit.Line(10, Kit.Text(Copy.Ordering("title"), Role.Label, bold: true),
            Kit.Text(Copy.Ordering("pinned"), Role.Caption, "muted")));
        var (order, hidden) = Current;
        OrderEditor.Append(page, Defaults, order, hidden, key => Labels[key], (ordered, off) =>
        {
            var next = ordered.SequenceEqual(Defaults) && off.SetEquals(Optional) ? null : new PrimaryTabs([.. ordered], [.. off]);
            Device.Set(Device.Settings with { Navigation = next });
            App.Window?.Tabs();
        }, Optional);
    }
}
