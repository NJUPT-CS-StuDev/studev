using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Ui;

internal static class OrderEditor
{
    public static void Append(StackPanel body, IReadOnlyList<string> defaults, IEnumerable<string> current,
        IEnumerable<string> off, Func<string, string> labelOf, Action<List<string>, HashSet<string>> save,
        IReadOnlyList<string>? defaultHidden = null)
    {
        var order = current.Where(defaults.Contains).Concat(defaults).Distinct().ToList();
        var hidden = off.Intersect(defaults).ToHashSet();
        var rows = new Grid();
        var items = new Dictionary<string, (Grid Row, CheckBox Visible, Tap Up, Tap Down)>();
        bool Default() => order.SequenceEqual(defaults) && (defaultHidden is null || hidden.SetEquals(defaultHidden));
        Tap? reset = null;
        reset = Kit.TextAction(defaultHidden is null ? Copy.Layer("reset") : Copy.Ordering("reset"), () =>
        {
            if (Default()) return;
            order = [.. defaults];
            if (defaultHidden is not null)
            {
                hidden = [.. defaultHidden];
                foreach (var (key, item) in items) item.Visible.IsChecked = !hidden.Contains(key);
            }
            save(order, hidden);
            Arrange();
        });
        void Arrange()
        {
            reset!.Visibility = Default() ? Visibility.Collapsed : Visibility.Visible;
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
            var name = labelOf(kind);
            var row = new Grid { MinHeight = 52, BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 1, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition());
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var toggle = new CheckBox { Content = name, MinWidth = 0, IsChecked = !hidden.Contains(kind) };
            toggle.Click += (_, _) =>
            {
                if (toggle.IsChecked == true) hidden.Remove(kind);
                else hidden.Add(kind);
                save(order, hidden);
                Arrange();
            };
            row.Children.Add(toggle);
            Tap Move(string word, int by)
            {
                var label = name + Copy.Ordering(word);
                var button = new Tap(Paint.Clear, Paint.Brush("surfaceSunken"))
                {
                    Content = Kit.Icon(CampusStyle.Glyph(word), 17, "muted", 24, 1.7),
                    Height = 40, Width = 40, CornerRadius = new(8)
                };
                AutomationProperties.SetName(button, label);
                ToolTipService.SetToolTip(button, label);
                button.Click += (_, _) =>
                {
                    var i = order.IndexOf(kind);
                    (order[i], order[i + by]) = (order[i + by], order[i]);
                    save(order, hidden);
                    Arrange();
                };
                return button;
            }
            var up = Move("up", -1);
            var down = Move("down", 1);
            var actions = Kit.Line(2, up, down);
            Grid.SetColumn(actions, 1);
            row.Children.Add(actions);
            rows.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            rows.Children.Add(row);
            items[kind] = (row, toggle, up, down);
        }
        Arrange();
        body.Children.Add(rows);
        body.Children.Add(reset);
    }
}
