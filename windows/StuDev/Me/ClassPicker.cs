using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Me;

public static class ClassPicker
{
    private static string Fold(string value) => System.Text.RegularExpressions.Regex.Replace(value.Normalize(System.Text.NormalizationForm.FormKC).ToUpperInvariant(), @"\s+", "");

    public static void Open()
    {
        var campus = Campus.Shared;
        var column = new StackPanel { Padding = new Thickness(20, 18, 16, 20), Spacing = 12 };
        column.Children.Add(Pages.SheetHead(Pages.SheetTitle(Copy.Schedule("chooseClass")), () => App.Window?.Close()));
        column.Children.Add(Kit.Text(Copy.Schedule(campus.Classes.Count == 0 ? "classUnavailable" : "classHint"), Role.Body, "muted", wrap: true));
        if (campus.Classes.Count > 0) AddSearch(column, campus);
        App.Window?.Sheet(column, 480);
    }

    private static void AddSearch(StackPanel column, Campus campus)
    {
        void Pick(TeachingClass item) { campus.Preferences.SetClass(item.Id); App.Window?.Close(); }
        var box = Kit.Field("", "例如 B240402", "班号或专业");
        column.Children.Add(Kit.SearchField(box));
        var results = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
        column.Children.Add(results);
        void Show()
        {
            results.Children.Clear();
            var needle = Fold(box.Text);
            if (needle.Length == 0) return;
            var matches = campus.Classes.Where(c => Fold($"{c.Name} {c.Major ?? ""}").Contains(needle)).Take(30).ToList();
            if (matches.Count == 0) { var none = Kit.Text(Copy.Schedule("noClass"), Role.Body, "muted"); none.Margin = new Thickness(0, 16, 0, 0); results.Children.Add(none); return; }
            foreach (var item in matches)
            {
                var said = string.Join(" · ", new[] { item.Major, item.Campus, item.Students is { } n ? $"{n} 人" : null }.Where(s => !string.IsNullOrEmpty(s)));
                var row = Kit.Column(2, Kit.Text(item.Name, Role.Body, bold: true), Kit.Text(said, Role.Label, "muted"));
                row.Padding = new Thickness(12, 10, 12, 10);
                var tap = new Tap(Paint.Brush("paper"), Paint.Brush("surfaceSunken")) { Content = row, CornerRadius = new CornerRadius(8) };
                Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(tap, item.Name);
                var chosen = item; tap.Click += (_, _) => Pick(chosen);
                results.Children.Add(tap);
            }
        }
        box.TextChanged += (_, _) => Show();
        box.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter) return;
            var needle = Fold(box.Text);
            var all = campus.Classes;
            var exact = all.FirstOrDefault(c => Fold(c.Name) == needle) ?? (all.Count(c => Fold($"{c.Name} {c.Major ?? ""}").Contains(needle)) == 1 ? all.First(c => Fold($"{c.Name} {c.Major ?? ""}").Contains(needle)) : null);
            if (exact is not null) Pick(exact);
        };
    }
}
