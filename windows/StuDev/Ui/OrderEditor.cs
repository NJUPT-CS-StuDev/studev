using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Ui;

internal static class OrderEditor
{
    public static void Append(StackPanel body, IReadOnlyList<string> defaults, IEnumerable<string> current,
        IEnumerable<string> off, Func<string, string> labelOf, Action<List<string>, HashSet<string>> save,
        IReadOnlyList<string>? defaultHidden = null, Func<string, string>? iconOf = null)
    {
        var order = current.Where(defaults.Contains).Concat(defaults).Distinct().ToList();
        var hidden = off.Intersect(defaults).ToHashSet();
        var rows = new Grid();
        var items = new Dictionary<string, (Grid Row, SwitchButton Visible, Tap Up, Tap Down)>();
        bool Default() => order.SequenceEqual(defaults) && (defaultHidden is null || hidden.SetEquals(defaultHidden));
        Tap? reset = null;
        reset = Kit.TextAction(defaultHidden is null ? Copy.Layer("reset") : Copy.Ordering("reset"), () =>
        {
            if (Default()) return;
            order = [.. defaults];
            if (defaultHidden is not null)
            {
                hidden = [.. defaultHidden];
                foreach (var (key, item) in items) item.Visible.IsOn = !hidden.Contains(key);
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
                AutomationProperties.SetHelpText(item.Up, index > 0 ? "" : "已在最前");
                AutomationProperties.SetHelpText(item.Down, index < order.Count - 1 ? "" : "已在最后");
                item.Row.TabIndex = index;
                AutomationProperties.SetPositionInSet(item.Row, index + 1);
                AutomationProperties.SetSizeOfSet(item.Row, order.Count);
            }
        }
        foreach (var kind in order)
        {
            var name = labelOf(kind);
            var toggle = Kit.Switch(!hidden.Contains(kind), shown =>
            {
                if (shown) hidden.Remove(kind);
                else hidden.Add(kind);
                save(order, hidden);
                Arrange();
            }, name);
            Tap Move(string word, int by)
            {
                var label = name + Copy.Ordering(word);
                var button = new Tap(Paint.Clear, Paint.Brush("surfaceSunken"))
                {
                    Content = Kit.LineIcon(by < 0 ? "ArrowUp" : "ArrowDown", 17),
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
            var row = Kit.ListRow(name, leading: iconOf == null ? null : Kit.LineIcon(iconOf(kind)),
                trailing: Kit.Line(2, up, down, toggle));
            rows.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            rows.Children.Add(row);
            items[kind] = (row, toggle, up, down);
        }
        Arrange();
        body.Children.Add(rows);
        body.Children.Add(reset);
    }
}
