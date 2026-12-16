// The frame every page shares, as the web's .sd.page .wrap: one centred column of one width, its header (a title,
// the line under it, the buttons at the end), tabs, and then what the page shows; all of it scrolls together.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace StuDev.Ui;

public static class Pages
{
    internal static Control? Find(DependencyObject at, Predicate<Control> matches)
    {
        if (at is Control control && matches(control)) return control;
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
            if (Find(VisualTreeHelper.GetChild(at, i), matches) is { } found) return found;
        return null;
    }

    // Use the same searchable, virtualized chooser for every long list. The parent form stays in place.
    public static Tap Picker(string label, IEnumerable<(string Key, string Text)> choices, string selected, Action<string> choose)
    {
        var options = choices.Select(o => new Option(o.Key, o.Text)).ToList();
        var current = options.Single(item => item.Key == selected);
        var words = Kit.Text(current.Label, Role.Label, wrap: true);
        Tap trigger = null!;
        trigger = Kit.Button(label, Open);
        trigger.Content = Kit.Line(8, words, Kit.Icon(Icons.Chevron, 14, "muted"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetHelpText(trigger, words.Text);
        void Open()
        {
            App.Window?.Sheet(label, new OptionList(label, options, current.Key, key =>
            {
                current = options.Single(item => item.Key == key);
                words.Text = current.Label;
                Microsoft.UI.Xaml.Automation.AutomationProperties.SetHelpText(trigger, words.Text);
                App.Window?.Back();
                choose(key);
            }, $"搜索{label}", $"没有匹配的{label}。"), 440);
        }
        return trigger;
    }

    public static FrameworkElement ChoiceField(string label, IEnumerable<(string Key, string Text)> choices,
        string selected, Action<string> choose)
    {
        var items = choices.ToList();
        return items.Count <= 5 ? Kit.Choice(items, selected, choose, label) : Picker(label, items, selected, choose);
    }

    public static ScrollViewer Frame(UIElement content, double width = 1040, double padding = 32)
    {
        var column = Centre(content, width); column.Padding = new Thickness(padding, 18, padding, 56);
        return new ScrollViewer { Content = column, HorizontalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
    }

    /** One column of at most `width`, the rest shared either side: a star column with a MaxWidth keeps it centred. */
    public static Grid Centre(UIElement content, double width)
    {
        var column = new Grid();
        column.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        column.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(10000, GridUnitType.Star), MaxWidth = width });
        column.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn((FrameworkElement)content, 1);
        column.Children.Add(content);
        return column;
    }

    public static PageHeader Header(string title, string subtitle, params UIElement[] actions) =>
        new(title, subtitle, actions: actions.Length == 0 ? null : Kit.Picks(actions))
        { Margin = new Thickness(0, 0, 0, Paint.Number("space", "l")) };

    public static StatusView Feedback(string message, Action? retry = null)
    {
        var view = new StatusView();
        if (retry == null) view.Show(MessageKind.Progress, message);
        else view.Show(MessageKind.Error, message, "重试", retry);
        return view;
    }

    /** Words in the middle of an empty place (.empty). */
    public static FrameworkElement Empty(string said, params UIElement[] under)
    {
        var message = new StatusView();
        message.Show(MessageKind.Empty, said);
        var column = Kit.Column(14, message);
        foreach (var child in under) column.Children.Add(child);
        column.HorizontalAlignment = HorizontalAlignment.Center; column.Padding = new Thickness(0, 56, 0, 56);
        foreach (var child in column.Children) if (child is FrameworkElement element) element.HorizontalAlignment = HorizontalAlignment.Center;
        return column;
    }

    /** A sheet's title row (.card-h): the title, and the cross that closes it. */
    public static Grid SheetHead(UIElement title, Action close)
    {
        var head = new Grid { ColumnSpacing = 10 };
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.Children.Add(title);
        var cross = new Tap(Paint.Clear, Paint.Brush("surfaceSunken")) { Content = Kit.Icon(Icons.Cross, 15, "faint"), Width = 28, Height = 28, CornerRadius = new CornerRadius(6), VerticalAlignment = VerticalAlignment.Top };
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(cross, "关闭");
        cross.Click += (_, _) => close();
        Grid.SetColumn(cross, 1); head.Children.Add(cross);
        return head;
    }

    public static TextBlock SheetTitle(string text, string colour = "ink")
    {
        var title = Kit.Text(text, Role.Heading, colour, wrap: true); title.FontSize = 20; title.LineHeight = 25;
        return title;
    }

    /** A small heading over a part of a page or sheet (.sh). */
    public static TextBlock Section(string text, string colour = "muted")
    {
        var words = Kit.Text(text, Role.Label, colour, bold: true); words.FontSize = 13; words.Margin = new Thickness(0, 16, 0, 6);
        return words;
    }
}
