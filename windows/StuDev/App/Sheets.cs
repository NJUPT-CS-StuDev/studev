using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using StuDev.Ui;

namespace StuDev;

public sealed partial class Shell
{
    // Menus keep their anchor and one card as the student moves down the tree.
    // A form takes the centre. Returning rebuilds the parent from current data.
    private sealed record Page(string Title, Action<StackPanel> Fill)
    {
        public string Focus = "";
        public double Offset;
    }
    private readonly Stack<Page> trail = new();
    private readonly Border card = new() { Shadow = new ThemeShadow(), Translation = new(0, 0, 48) };
    private readonly Grid scrim = new();
    private readonly ScrollViewer scroll = new() { VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
        HorizontalScrollMode = ScrollMode.Disabled, IsTabStop = true, TabFocusNavigation = KeyboardNavigationMode.Cycle };
    private Control? opener;
    private bool anchored;

    private void SetupSheets()
    {
        scrim.Tapped += (_, _) => Close();
        card.Child = scroll;
        layer.Children.Add(scrim);
        layer.Children.Add(card);
        root.SizeChanged += (_, _) => PlaceCard();
        root.KeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Escape || !SheetOpen) return;
            e.Handled = true;
            Back();
        };
    }

    private void PlaceCard()
    {
        if (!SheetOpen) return;
        var narrow = root.ActualWidth < 600;
        var side = anchored && !narrow;
        var right = 12.0;
        var top = 56.0;
        if (side && opener is { IsLoaded: true })
        {
            var corner = opener.TransformToVisual(root).TransformPoint(new(opener.ActualWidth, opener.ActualHeight));
            right = Math.Clamp(root.ActualWidth - corner.X, 12, Math.Max(12, root.ActualWidth - card.Width - 12));
            top = Math.Clamp(corner.Y + 8, 8, Math.Max(8, root.ActualHeight - 240));
        }
        scrim.Background = side ? Paint.Clear : Paint.Brush("scrim");
        card.HorizontalAlignment = side ? HorizontalAlignment.Right : HorizontalAlignment.Center;
        card.VerticalAlignment = side ? VerticalAlignment.Top : narrow ? VerticalAlignment.Bottom : VerticalAlignment.Center;
        card.Margin = side ? new(0, top, right, 0) : new(0);
        card.MaxWidth = Math.Max(0, root.ActualWidth - (narrow ? 0 : 24));
        card.MaxHeight = Math.Max(0, side ? root.ActualHeight - top - 12 : root.ActualHeight * .91);
        var radius = Paint.Number("radius", "sheet");
        card.CornerRadius = narrow ? new(radius, radius, 0, 0) : new(radius);
        card.BorderThickness = new Thickness(side || Paint.Dark ? 1 : 0);
    }

    private void Remember()
    {
        if (!SheetOpen) opener = FocusManager.GetFocusedElement(root.XamlRoot) as Control;
        else if (anchored && trail.TryPeek(out var page))
        {
            page.Offset = scroll.VerticalOffset;
            page.Focus = FocusManager.GetFocusedElement(root.XamlRoot) is Control item ? AutomationProperties.GetName(item) : "";
        }
    }

    internal void Menu(string title, Action<StackPanel> fill)
    {
        Remember();
        trail.Push(new Page(title, fill));
        DrawMenu();
    }

    internal void RefreshMenu()
    {
        if (!anchored || !SheetOpen) return;
        Remember();
        DrawMenu();
    }

    private void DrawMenu()
    {
        var page = trail.Peek();
        var label = Pages.SheetTitle(page.Title);
        label.VerticalAlignment = VerticalAlignment.Center;
        var head = trail.Count > 1 ? (UIElement)Kit.Line(8, Kit.Button("返回", Back, Icons.Back, iconOnly: true), label) : label;
        var content = Kit.Column(8, Pages.SheetHead(head, Close));
        content.Padding = new Thickness(20, 18, 20, 16);
        page.Fill(content);
        Present(content, 380, page);
    }

    public void Sheet(FrameworkElement content, double width = 460, Action? closed = null)
    {
        Remember();
        Present(content, width, null, closed);
    }

    private void Present(FrameworkElement content, double width, Page? menu, Action? closed = null)
    {
        closing?.Invoke();
        closing = closed;
        anchored = menu != null;
        card.Width = width;
        card.Background = Paint.Brush("paper");
        card.BorderBrush = Paint.Brush("line");
        AutomationProperties.SetAutomationId(card, anchored ? "personal-menu" : "sheet");
        content.Loaded += (_, _) =>
        {
            if (!ReferenceEquals(scroll.Content, content)) return;
            scroll.ChangeView(null, menu?.Offset ?? 0, null, true);
            var target = menu is { Focus.Length: > 0 } ? Find(content, c => AutomationProperties.GetName(c) == menu.Focus) : null;
            (target ?? Find(content, c => c is TextBox { Text.Length: 0 }) ?? scroll).Focus(FocusState.Programmatic);
        };
        scroll.Content = content;
        layer.Visibility = Visibility.Visible;
        PlaceCard();
    }

    private static Control? Find(DependencyObject at, Predicate<Control> matches)
    {
        if (at is Control control && matches(control)) return control;
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
            if (Find(VisualTreeHelper.GetChild(at, i), matches) is { } found) return found;
        return null;
    }

    internal void Back()
    {
        if (anchored) trail.TryPop(out _);
        if (trail.Count == 0) Close(); else DrawMenu();
    }

    public new void Close()
    {
        if (!SheetOpen) return;
        layer.Visibility = Visibility.Collapsed;
        scroll.Content = null;
        trail.Clear();
        if (opener is { IsLoaded: true }) opener.Focus(FocusState.Programmatic);
        opener = null;
        var done = closing; closing = null; done?.Invoke();
    }
    public bool SheetOpen => layer.Visibility == Visibility.Visible;
}
