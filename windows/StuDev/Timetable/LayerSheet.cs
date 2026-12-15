using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

internal static class LayerSheet
{
    public static void Show(Campus campus)
    {
        var prefs = campus.Preferences;
        var order = (prefs.Get("layers", StorageJson.Default.ListString) ?? CampusLine.LayerOrder.ToList()).ToList();
        var hidden = (prefs.Get("hiddenLayers", StorageJson.Default.ListString) ?? []).ToHashSet();
        var body = Kit.Column(6,
            Pages.SheetHead(Pages.SheetTitle(Copy.Layer("title")), () => App.Window?.Close()),
            Kit.Text(Copy.Layer("help"), Role.Label, "muted", wrap: true));
        body.Padding = new Thickness(20);
        var rows = new Grid();
        var items = new Dictionary<string, (Grid Row, Tap Up, Tap Down)>();
        Tap? reset = null;
        reset = Kit.TextAction(Copy.Layer("reset"), () =>
        {
            if (order.SequenceEqual(CampusLine.LayerOrder)) return;
            order = CampusLine.LayerOrder.ToList();
            prefs.Change("layers", null);
            Arrange();
        });
        void Arrange()
        {
            reset!.Visibility = order.SequenceEqual(CampusLine.LayerOrder) ? Visibility.Collapsed : Visibility.Visible;
            for (var index = 0; index < order.Count; index++)
            {
                var item = items[order[index]];
                Grid.SetRow(item.Row, index);
                item.Up.IsEnabled = index > 0;
                item.Down.IsEnabled = index < order.Count - 1;
                item.Up.Opacity = item.Up.IsEnabled ? 1 : .36;
                item.Down.Opacity = item.Down.IsEnabled ? 1 : .36;
                item.Row.TabIndex = index;
                AutomationProperties.SetPositionInSet(item.Row, index + 1);
                AutomationProperties.SetSizeOfSet(item.Row, order.Count);
            }
        }
        foreach (var kind in order)
        {
            var name = Copy.Layer(kind);
            var row = new Grid { MinHeight = 52, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 1, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition());
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var toggle = new CheckBox { Content = name, MinWidth = 0, IsChecked = !hidden.Contains(kind) };
            toggle.Click += (_, _) =>
            {
                if (toggle.IsChecked == true) hidden.Remove(kind);
                else hidden.Add(kind);
                prefs.Set("hiddenLayers", CampusLine.LayerOrder.Where(hidden.Contains).ToList(), StorageJson.Default.ListString);
            };
            row.Children.Add(toggle);
            Tap Move(string word, int by)
            {
                var label = Copy.Layer(word);
                var button = Kit.TextAction(label, () =>
                {
                    var i = order.IndexOf(kind);
                    (order[i], order[i + by]) = (order[i + by], order[i]);
                    prefs.Set("layers", order, StorageJson.Default.ListString);
                    Arrange();
                });
                AutomationProperties.SetName(button, name + label);
                return button;
            }
            var up = Move("up", -1);
            var down = Move("down", 1);
            var actions = Kit.Line(16, up, down);
            Grid.SetColumn(actions, 1);
            row.Children.Add(actions);
            rows.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            rows.Children.Add(row);
            items[kind] = (row, up, down);
        }
        Arrange();
        body.Children.Add(rows);
        body.Children.Add(Kit.Text(Copy.Layer("reminders"), Role.Label, "muted", wrap: true));
        body.Children.Add(reset);
        App.Window?.Sheet(body, 480);
    }
}
