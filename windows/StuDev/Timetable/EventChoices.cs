using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Data;
using StuDev.Me;
using StuDev.Ui;
using StuDev.World;

namespace StuDev.Timetable;

internal static class EventChoices
{
    private static readonly (string Key, string Label)[] Rules = [("must","必须避开"),("prefer","尽量避开"),("allow","允许重叠")];

    public static FrameworkElement Make(Campus campus, CampusLine line, LineEvent e)
    {
        var store = campus.Preferences;
        var term = line.Term.Term;
        var scope = new CheckBox { Content = e.Kind == "lab" ? "应用到这门实验的全部时段" : "应用到这门课的全部时段", IsChecked = e.Kind == "class" };
        var content = new StackPanel { Spacing = 8 };
        var button = new Expander { Header = "时间冲突", Content = content, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Stretch };
        var controls = new Border();
        if (e.Kind is "class" or "lab") content.Children.Add(scope);
        content.Children.Add(controls);
        var own = Choices.PreferenceKey(e, term);
        var owner = store.Owner;
        Dictionary<string, EventChoice> Read() => store.Get("events", StorageJson.Default.DictionaryStringEventChoice) ?? [];
        void Change(bool series, Func<EventChoice,EventChoice> update)
        {
            if (owner != store.Owner || term != campus.Term?.Term) return;
            var events = Read();
            void Put(string key, EventChoice choice)
            {
                if (choice.Layer is null && choice.Avoid is null) events.Remove(key);
                else events[key] = choice;
            }
            var key = Choices.PreferenceKey(e, term, series);
            Put(key, update(events.GetValueOrDefault(key) ?? new()));
            if (series && own != key && events.TryGetValue(own, out var single))
                Put(own, single with { Avoid = null });
            store.Set("events", events, StorageJson.Default.DictionaryStringEventChoice);
            Draw();
        }
        void Draw()
        {
            var saved = Read();
            var current = Choices.Preference(e, term, saved);
            button.Header = "时间冲突 · " + Rules.First(pair => pair.Key == current.Avoid).Label;
            var panel = new StackPanel { Spacing = 8 };
            panel.Children.Add(Kit.Choice(Rules, current.Avoid!, value => Change(scope.IsChecked == true, c => c with { Avoid = value })));
            panel.Children.Add(Kit.Text("自动排任务时会按这个选择避开时段。上课和提醒照常。", Role.Caption, "muted", wrap: true));
            panel.Children.Add(Kit.TextAction("恢复默认规则", () => Change(scope.IsChecked == true, c => c with { Avoid = null })));
            panel.Children.Add(Kit.Button("将这一次置顶", () => Change(false, c => c with { Layer = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() })));
            if (saved.GetValueOrDefault(own)?.Layer != null)
                panel.Children.Add(Kit.TextAction("取消置顶", () => Change(false, c => c with { Layer = null })));
            controls.Child = panel;
        }
        Draw();
        return button;
    }
}
