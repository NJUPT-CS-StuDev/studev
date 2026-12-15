using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;
using static StuDev.Copy;

namespace StuDev.Timetable;

internal static class EventChoices
{
    private static readonly (string Key, string Label)[] Rules = [("must", Planning("must")), ("prefer", Planning("prefer")), ("allow", Planning("allow"))];

    public static FrameworkElement Make(Campus campus, CampusLine line, LineEvent e, DayLayout day)
    {
        var store = campus.Preferences;
        var term = line.Term.Term;
        var owner = store.Owner;
        var own = Choices.PreferenceKey(e, term);
        var lab = e.Kind == "lab";
        var repeat = lab || e.Kind == "class";
        Dictionary<string, EventChoice> Read() => store.Get("events", StorageJson.Default.DictionaryStringEventChoice) ?? [];
        var series = e.Kind == "class" && Read().GetValueOrDefault(own)?.Avoid is null;
        var root = new StackPanel();
        var details = new StackPanel { Visibility = Visibility.Collapsed, Spacing = 8, Margin = new Thickness(0, 0, 0, 12) };
        var title = Kit.Text(Planning("title"), Role.Body, wrap: true);
        var value = Kit.Text("", Role.Label, "muted");
        var pin = Kit.Text("", Role.Label, "brand");
        FrameworkElement header = null!, toggle = null!;
        header = Kit.Row("", Label(title, value), () => {
            details.Visibility = details.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
            Draw();
        });
        root.Children.Add(header);
        root.Children.Add(details);
        var layered = !line.HiddenLayers.Contains(e.Kind) && day.Overlaps.Any(item => !line.HiddenLayers.Contains(item.Kind));
        toggle = Kit.Row("", Label(Kit.Text(Planning("overlap"), Role.Body, wrap: true), pin),
            () => Change(false, c => c with { Layer = c.Layer is null ? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() : null }));
        if (layered) root.Children.Add(toggle);

        void Change(bool whole, Func<EventChoice, EventChoice> update)
        {
            if (owner != store.Owner || term != campus.Term?.Term) return;
            var events = Read();
            Choices.Change(e, term, events, whole, update);
            store.Set("events", events, StorageJson.Default.DictionaryStringEventChoice);
            Draw();
        }
        void Draw()
        {
            var saved = Read();
            var current = Choices.Preference(e, term, saved);
            var sitting = saved.GetValueOrDefault(own);
            var inherited = repeat ? saved.GetValueOrDefault(Choices.PreferenceKey(e, term, true))?.Avoid : null;
            value.Text = Planning(current.Avoid!);
            pin.Text = Planning(sitting?.Layer is null ? "pin" : "unpin");
            AutomationProperties.SetName(toggle, Planning("overlap") + " " + pin.Text);
            AutomationProperties.SetName(header, title.Text + " " + value.Text);
            if (details.Visibility != Visibility.Visible) return;
            details.Children.Clear();
            if (repeat) details.Children.Add(Kit.Choice([("once", Planning("once")), ("series", Planning(lab ? "lab" : "course"))],
                series ? "series" : "once", key => { series = key == "series"; Draw(); }));
            var picked = series ? inherited ?? Choices.DefaultAvoid(e) : current.Avoid!;
            details.Children.Add(Kit.Choice(Rules, picked, next => Change(series, c => c with { Avoid = next })));
            var note = Kit.Text(Planning(picked + "Note"), Role.Caption, "muted", wrap: true);
            if ((series ? inherited : sitting?.Avoid) is null) details.Children.Add(note);
            else
            {
                var reset = series || inherited is null ? "reset" : lab ? "followLab" : "followCourse";
                details.Children.Add(Label(note, Kit.TextAction(Planning(reset), () => Change(series, c => c with { Avoid = null }))));
            }
        }
        Draw();
        return root;
    }

    private static Grid Label(FrameworkElement label, FrameworkElement value)
    {
        var grid = new Grid { ColumnSpacing = 8 };
        grid.ColumnDefinitions.Add(new ColumnDefinition());
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        label.VerticalAlignment = value.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(value, 1);
        grid.Children.Add(label);
        grid.Children.Add(value);
        return grid;
    }
}
