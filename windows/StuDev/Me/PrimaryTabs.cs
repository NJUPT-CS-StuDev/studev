using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.Me;

public sealed record PrimaryTabs(List<string> Order, List<string> Hidden)
{
    private static readonly PersonalMenu.Destination[][] Groups = PersonalMenu.Groups("primary");
    private static readonly Dictionary<string, PersonalMenu.Destination> Items = Groups.SelectMany(group => group).ToDictionary(item => item.Key);
    private static readonly List<string> Defaults = Groups.Skip(1).SelectMany(x => x).Select(p => p.Key).ToList();
    private static readonly List<string> Optional = Groups.Last().Select(p => p.Key).ToList();
    private static PrimaryTabs Current => Device.Settings.Navigation ?? new(Defaults, Optional);

    internal static IEnumerable<PersonalMenu.Destination> Visible()
    {
        var (order, hidden) = Current;
        return Groups.First().Concat(order.Where(Defaults.Contains).Concat(Defaults).Except(hidden).Select(key => Items[key]));
    }

    internal static void Edit(StackPanel page)
    {
        page.Children.Add(Kit.Line(10, Kit.Text(Copy.Ordering("title"), Role.Label, bold: true),
            Kit.Text(Copy.Ordering("pinned"), Role.Caption, "muted")));
        var (order, hidden) = Current;
        OrderEditor.Append(page, Defaults, order, hidden, key => Items[key].Label, (ordered, off) =>
        {
            var next = ordered.SequenceEqual(Defaults) && off.SetEquals(Optional) ? null : new PrimaryTabs([.. ordered], [.. off]);
            Device.Set(Device.Settings with { Navigation = next });
            App.Window?.Tabs();
        }, Optional, key => Items[key].Icon);
    }
}
