// The frame every page shares, as the web's .sd.page .wrap: one centred column of one width, its header (a title,
// the line under it, the buttons at the end), tabs, and then what the page shows; all of it scrolls together.
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using StuDev.World;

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
    public static Tap Picker(string label, IEnumerable<(string Key, string Text)> choices, string selected, Action<string> choose) =>
        Kit.SelectionField(label, choices.Select(o => new Option(o.Key, o.Text)).ToList(), selected, key =>
        {
            App.Window?.Back();
            choose(key);
        }, list => App.Window?.Sheet(label, list, 440), $"搜索{label}", $"没有匹配的{label}。");

    public static ScrollViewer Frame(UIElement content, double width = 1040, double padding = 32, double bottom = 56)
    {
        var column = Centre(content, width); column.Padding = new Thickness(padding, 18, padding, bottom);
        return new ScrollViewer { Content = column, HorizontalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalContentAlignment = VerticalAlignment.Stretch };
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

    public static PageHeader MomentHeader(Moment at, Action<Moment> change, string resetLabel, Action? reset, string? holiday = null)
    {
        var day = at.Date == Moment.Now().Date ? "今天" : Clock.Weekdays[Clock.Weekday(at.Date)];
        var label = $"{day} {Clock.DateLabel(at.Date)}{(holiday is not null ? $" · {holiday}" : "")}";
        var date = Kit.Text(label, Role.Label, "muted", wrap: true);
        date.TextAlignment = TextAlignment.Center;
        var stepper = Kit.Stepper("前一天", () => change(at with { Date = at.Date.AddDays(-1) }), date,
            "后一天", () => change(at with { Date = at.Date.AddDays(1) }));
        return new PageHeader(Clock.Hm(at.Min), scope: stepper, actions: reset == null ? null : Kit.ToolAction(resetLabel, reset));
    }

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
