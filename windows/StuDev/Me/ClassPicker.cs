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
        App.Window?.Menu(Copy.Schedule("chooseClass"), column =>
        {
            if ((campus.Classes.Count == 0 ? Copy.Schedule("classUnavailable") : campus.Advice("classHint")) is { } hint)
                column.Children.Add(Kit.Text(hint, Role.Label, "muted", wrap: true));
            if (campus.Classes.Count > 0) AddSearch(column, campus);
        });
    }

    private static void AddSearch(StackPanel column, Campus campus)
    {
        void Pick(string id) { campus.Preferences.SetClass(id); App.Window?.Close(); }
        var options = campus.Classes.Select(item => new Option(item.Id, item.Name,
            string.Join(" · ", new[] { item.Major, item.Campus, item.Students is { } n ? $"{n} 人" : null }
                .Where(s => !string.IsNullOrEmpty(s))))).ToList();
        var chosen = options.FirstOrDefault(item => item.Key == campus.Preferences.Class)?.Key;
        var choices = new OptionList("班级", options, chosen, Pick, "班号或专业", Copy.Schedule("noClass"));
        choices.Filter.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter) return;
            var needle = Fold(choices.Filter.Text);
            if (needle.Length == 0) return;
            var exact = options.FirstOrDefault(c => Fold(c.Label) == needle);
            var matches = options.Where(c => Fold(c.Label).Contains(needle) || Fold(c.Note ?? "").Contains(needle)).Take(2).ToList();
            if ((exact ?? (matches.Count == 1 ? matches[0] : null)) is { } option) { e.Handled = true; Pick(option.Key); }
        };
        column.Children.Add(choices);
    }
}
