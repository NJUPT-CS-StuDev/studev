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

    public static ComboBox ChoiceField(string label, IEnumerable<(string Key, string Text)> choices, string selected, Action<string> choose)
    {
        var box = new ComboBox { MinWidth = 170, HorizontalAlignment = HorizontalAlignment.Stretch };
        foreach (var (key, text) in choices) { var item = new ComboBoxItem { Content = text, Tag = key }; box.Items.Add(item); if (key == selected) box.SelectedItem = item; }
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(box, label);
        box.SelectionChanged += (_, _) => { if (box.SelectedItem is ComboBoxItem { Tag: string value }) choose(value); };
        return box;
    }

    public static ScrollViewer Frame(UIElement content, double width = 1040)
    {
        var column = Centre(content, width); column.Padding = new Thickness(32, 26, 32, 56);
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

    /** A page's header (.ph): the title and the line under it on the left, the page's buttons on the right. */
    public static Grid Header(string title, string subtitle, params UIElement[] actions) => Header(title, subtitle, null, false, actions);

    /** The selector can share a wide heading. On smaller windows it gets the full row below the title and actions. */
    public static Grid Header(string title, string subtitle, FrameworkElement? selector, bool inline, params UIElement[] actions)
    {
        var header = new Grid { Margin = new Thickness(0, 0, 0, 18) };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var heading = Kit.Text(title, Role.Title, wrap: true);
        var caption = Kit.Text(subtitle, Role.Label, "muted", wrap: true);
        var acts = Kit.Line(6, actions);
        header.ColumnSpacing = 12;
        if (selector == null)
        {
            var words = Kit.Column(4, heading);
            if (subtitle.Length > 0) words.Children.Add(caption);
            header.Children.Add(words);
            acts.VerticalAlignment = VerticalAlignment.Bottom;
        }
        else
        {
            // Let long labels and larger text reflow instead of overlaying the next control.
            Grid Centered(TextBlock text)
            {
                text.VerticalAlignment = VerticalAlignment.Center;
                return new Grid { MinHeight = Paint.Number("size", "control"), Children = { text } };
            }
            var row = new WrapRow { Gap = 12 };
            if (inline) row.Children.Add(Centered(heading));
            else
            {
                header.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                header.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                header.RowSpacing = 10;
                header.Children.Add(Centered(heading));
                Grid.SetColumnSpan(row, 2); Grid.SetRow(row, 1);
            }
            row.Children.Add(selector);
            if (subtitle.Length > 0) row.Children.Add(Centered(caption));
            header.Children.Add(row);
            acts.VerticalAlignment = VerticalAlignment.Center;
        }
        Grid.SetColumn(acts, 1); header.Children.Add(acts);
        return header;
    }

    /** Words in the middle of an empty place (.empty). */
    public static FrameworkElement Empty(string said, params UIElement[] under)
    {
        var column = Kit.Column(14, Kit.Text(said, Role.Body, "muted", wrap: true));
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
