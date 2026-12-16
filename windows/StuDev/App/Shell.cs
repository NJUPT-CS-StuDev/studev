using Microsoft.UI.Input;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using StuDev.Ui;

namespace StuDev;

/** A page of the window: made once, kept, and told when it is shown again. */
public abstract partial class Screen : Grid
{
    public virtual void Shown(object? argument) { }
}

public sealed partial class Shell : Window
{
    private readonly Grid root = new();
    private readonly Grid body = new();
    private readonly Grid header;
    private AppWindowPresenter? previousWorldPresenter;
    private GridLength previousHeaderHeight;
    private readonly WrapRow nav = new() { Gap = 4, RowGap = 0, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly WrapRow actions = new() { Gap = 0, RowGap = 0, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
    private readonly Dictionary<string, Screen> screens = new();
    private readonly Me.AccountAvatar face = new(28);
    private readonly TextBlock faceName = new() { FontSize = 12, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center };
    private readonly StackPanel faceRow = new() { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
    private readonly Tap me = new();
    private readonly Tap themeToggle = new();
    private readonly Tap share = new();
    private readonly TextBlock shareLabel = Kit.Text("分享", Role.Label, "muted");
    private readonly ColumnDefinition inset = new() { Width = new GridLength(140) };
    private FrameworkElement? wordmark;
    private string shown = "";
    private bool seenForeground;

    public Shell()
    {
        Title = "StuDev";
        ExtendsContentIntoTitleBar = true;
        AppWindow.TitleBar.PreferredHeightOption = TitleBarHeightOption.Tall;
        AppWindow.SetIcon(Path.Combine(AppContext.BaseDirectory, "Assets", "StuDev.ico"));
        root.Background = Paint.Brush("paper");
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var bar = header = new Grid { BorderBrush = Paint.Brush("line"), BorderThickness = new Thickness(0, 0, 0, 1), Padding = new Thickness(20, 0, 0, 0) };
        bar.RowDefinitions.Add(new RowDefinition { Height = new GridLength(47) });
        bar.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        bar.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        foreach (var width in new[] { GridLength.Auto, GridLength.Auto, new GridLength(1, GridUnitType.Star), GridLength.Auto }) bar.ColumnDefinitions.Add(new ColumnDefinition { Width = width });
        bar.ColumnDefinitions.Add(inset);
        var mark = Kit.Text("StuDev", Role.Body, bold: true); mark.FontSize = 17; mark.FontWeight = Microsoft.UI.Text.FontWeights.Bold; mark.CharacterSpacing = -30;
        mark.VerticalAlignment = VerticalAlignment.Center; mark.Margin = new Thickness(0, 0, 28, 2); mark.IsHitTestVisible = false;
        wordmark = mark;
        bar.Children.Add(mark);
        Grid.SetColumn(nav, 1); bar.Children.Add(nav);
        var drag = new Grid { Background = Paint.Clear }; Grid.SetColumn(drag, 2); bar.Children.Add(drag);
        themeToggle.Width = 34; themeToggle.Height = 34; themeToggle.CornerRadius = Kit.Capsule(34);
        themeToggle.Margin = new Thickness(0, 0, 2, 0); themeToggle.VerticalAlignment = VerticalAlignment.Center;
        themeToggle.Ground(Paint.Clear, Paint.Brush("surfaceSunken"));
        themeToggle.Click += (_, _) => Me.Appearance.Set((Me.Appearance.Current + 1) % 3);
        Grid.SetColumn(actions, 3); bar.Children.Add(actions);
        actions.Children.Add(themeToggle);
        var shareIcon = Kit.LineIcon(PersonalMenu.Find("profile", "share").Icon, 17); shareIcon.Margin = new Thickness(0, 1, 0, 0);
        var shareRow = Kit.Line(5, shareIcon, shareLabel);
        shareRow.VerticalAlignment = shareLabel.VerticalAlignment = VerticalAlignment.Center;
        share.Content = shareRow; share.Height = 34; share.MinWidth = 36; share.CornerRadius = new CornerRadius(8);
        share.Padding = new Thickness(7, 0, 7, 0); share.Margin = new Thickness(0, 0, 5, 0);
        share.VerticalAlignment = VerticalAlignment.Center; share.Ground(Paint.Clear, Paint.Brush("surfaceSunken"));
        AutomationProperties.SetName(share, "分享 StuDev"); ToolTipService.SetToolTip(share, "分享 StuDev");
        share.Click += (_, _) => ShareSite();
        actions.Children.Add(share);
        faceRow.Children.Add(face); faceRow.Children.Add(faceName);
        me.Content = faceRow; me.Height = Paint.Number("size", "search"); me.MinWidth = Paint.Number("size", "target"); me.Padding = new Thickness(4, 0, 12, 0); me.CornerRadius = Kit.Capsule(me.Height); me.VerticalAlignment = VerticalAlignment.Center; me.Margin = new Thickness(0, 0, 8, 0);
        AutomationProperties.SetName(me, "我"); AutomationProperties.SetAutomationId(me, "me");
        me.Click += (_, _) => Me.ProfileMenu.Open();
        actions.Children.Add(me);
        face.Changed += () => AutomationProperties.SetHelpText(me, face.Status);
        Face();
        ThemeButton();
        Me.Account.Shared.Changed += () => DispatcherQueue.TryEnqueue(Face);
        World.Campus.Shared.Preferences.Changed += changed => { if (changed.Contains("appearance")) DispatcherQueue.TryEnqueue(ThemeButton); };
        root.Children.Add(bar);
        SetTitleBar(drag);

        Grid.SetRow(body, 1); root.Children.Add(body);
        Grid.SetRowSpan(layer, 2); root.Children.Add(layer);
        Content = root;
        root.PreviewKeyDown += (_, e) =>
        {
            if (e.Key != Windows.System.VirtualKey.F11 || shown != "map" ||
                screens[shown] is not World.WorldGameScreen { CanToggleFullscreen: true } world) return;
            static bool Down(Windows.System.VirtualKey key) =>
                InputKeyboardSource.GetKeyStateForCurrentThread(key).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down);
            if (Down(Windows.System.VirtualKey.Control) || Down(Windows.System.VirtualKey.Shift) ||
                Down(Windows.System.VirtualKey.Menu) || Down(Windows.System.VirtualKey.LeftWindows) ||
                Down(Windows.System.VirtualKey.RightWindows)) return;
            e.Handled = true;
            if (!e.KeyStatus.WasKeyDown) world.ToggleFullscreen();
        };
        root.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, _) => RenewOnInput()), true);
        root.AddHandler(UIElement.KeyDownEvent, new KeyEventHandler((_, _) => RenewOnInput()), true);
        root.ActualThemeChanged += (_, _) => Turned();
        bar.SizeChanged += (_, _) => AccountWidth();
        nav.SizeChanged += (_, _) => AccountWidth();
        share.SizeChanged += (_, _) => AccountWidth();
        // The caption buttons' width can read 0 while a window comes back from the tray or from minimized, and changes
        // with the display's scale; it is read again on every change and a reading of none keeps the last.
        AppWindow.Changed += (_, e) => { if (e.DidSizeChange || e.DidPositionChange || e.DidVisibilityChange || e.DidPresenterChange) Inset(); };
        Activated += (_, state) => {
            Inset();
            if (state.WindowActivationState == WindowActivationState.Deactivated) return;
            if (!seenForeground || Me.Account.Shared.NeedsRenewal) _ = App.RefreshAccount();
            seenForeground = true;
            World.Campus.Shared.Resume();
            App.Syncing?.Soon();
        };
        Place();
    }

    internal bool WorldFullscreen => previousWorldPresenter != null;

    internal void SetWorldFullscreen(bool enabled)
    {
        if (enabled == WorldFullscreen) return;
        if (enabled)
        {
            if (shown != "map" || SheetOpen || AppWindow.Presenter.Kind == AppWindowPresenterKind.FullScreen) return;
            var previous = AppWindow.Presenter;
            AppWindow.SetPresenter(AppWindowPresenterKind.FullScreen);
            previousWorldPresenter = previous;
            previousHeaderHeight = root.RowDefinitions[0].Height;
            root.RowDefinitions[0].Height = new GridLength(0);
            header.Visibility = Visibility.Collapsed;
        }
        else if (previousWorldPresenter is { } previous)
        {
            // Restore the same presenter, including its overlapped/maximized placement.
            AppWindow.SetPresenter(previous);
            previousWorldPresenter = null;
            root.RowDefinitions[0].Height = previousHeaderHeight;
            header.Visibility = Visibility.Visible;
        }
    }

    private static void RenewOnInput()
    {
        if (Me.Account.Shared.NeedsRenewal) _ = App.RefreshAccount();
    }

    /** Opens an entry, or 我; its page is made the first time and kept. */
    public void Open(string entry, object? argument = null)
    {
        if (SheetOpen) Close();
        if (entry != "me") AccountPages(false);
        if (!screens.TryGetValue(entry, out var screen))
        {
            screen = entry switch
            {
                "timetable" => new Timetable.TimetableScreen(),
                "me" => new Me.MeScreen(),
                "knowledge" => new Knowledge.KnowledgeScreen(),
                "search" => new Search.SearchScreen(),
                "ai" => new Ai.AiScreen(),
                "map" => new World.WorldGameScreen(),
                _ => new Later(entry),
            };
            screens[entry] = screen;
        }
        if (shown != entry)
        {
            // A WebView2 controller needs to remain in the visual tree to suspend and resume its document.
            // Other pages keep their previous detach-on-leave behavior.
            if (screens.TryGetValue(shown, out var previous))
            {
                if (previous is World.WorldGameScreen world) { world.Leave(); world.Visibility = Visibility.Collapsed; }
                else body.Children.Remove(previous);
            }
            if (!body.Children.Contains(screen)) body.Children.Add(screen);
            screen.Visibility = Visibility.Visible; shown = entry;
            var rise = new TransitionCollection { new EntranceThemeTransition { FromVerticalOffset = 12 } };
            screen.Transitions = rise;
            Tabs();
        }
        screen.Shown(argument);
    }

    /** One's face in the bar: the QQ picture, the nickname's first character, or the outline of nobody. */
    private void Face()
    {
        var user = Me.Account.Shared.User;
        me.Ground(Paint.Brush("surfaceSunken"), Paint.Brush("surface"));
        faceName.Text = user?.Nickname ?? "未登录"; faceName.Foreground = Paint.Brush("muted");
        AutomationProperties.SetName(me, $"我 · {faceName.Text}");
        face.Show(user);
        AutomationProperties.SetHelpText(me, face.Status);
        AccountWidth();
    }

    /** Account pages already show who is signed in; their header does not repeat the entry to one's settings. */
    public void AccountPages(bool shown) { me.Visibility = shown ? Visibility.Collapsed : Visibility.Visible; AccountWidth(); }

    private void AccountWidth()
    {
        if (root.ActualWidth <= 0) return;
        if (wordmark is not null) wordmark.Visibility = root.ActualWidth < 720 ? Visibility.Collapsed : Visibility.Visible;
        shareLabel.Visibility = root.ActualWidth < 960 ? Visibility.Collapsed : Visibility.Visible;
        var iconOnly = root.ActualWidth < 350 + 76 * nav.Children.Count + (wordmark?.Visibility == Visibility.Visible ? 90 : 0);
        foreach (var tap in nav.Children.OfType<Tap>())
        {
            var inset = iconOnly ? 10 : root.ActualWidth < 800 ? 8 : 12;
            tap.Padding = new Thickness(inset, 0, inset, 0);
            if (tap.Content is StackPanel panel) panel.Children[1].Visibility = iconOnly ? Visibility.Collapsed : Visibility.Visible;
        }
        // The native caption buttons and a draggable space always own the first row.
        // Measure the unwrapped navigation so moving it below never makes it oscillate.
        var free = root.ActualWidth - inset.Width.Value - 36;
        var buttons = themeToggle.DesiredSize.Width + share.DesiredSize.Width
            + (me.Visibility == Visibility.Visible ? me.MinWidth + me.Margin.Right : 0);
        var navWidth = nav.Children.Sum(item => item.DesiredSize.Width) + Math.Max(0, nav.Children.Count - 1) * nav.Gap;
        var markWidth = wordmark?.Visibility == Visibility.Visible ? wordmark.DesiredSize.Width : 0;
        var lowerNav = free < 20 + markWidth + navWidth + buttons;
        var lowerActions = free < markWidth + buttons;
        header.Padding = new Thickness(lowerNav ? 0 : 20, 0, 0, 0);
        void PlaceGroup(WrapRow group, int column, int lowerRow, bool below)
        {
            Grid.SetRow(group, below ? lowerRow : 0);
            Grid.SetColumn(group, below ? 0 : column);
            Grid.SetColumnSpan(group, below ? header.ColumnDefinitions.Count : 1);
            group.Margin = new Thickness(0, 0, 0, below && group.Children.Count > 0 ? 6 : 0);
        }
        PlaceGroup(nav, 1, 1, lowerNav);
        PlaceGroup(actions, 3, 2, lowerActions);
        var remaining = free - 20 - markWidth - navWidth - buttons - 24 - (CampusStyle.Number("size", "accountBase") - me.MinWidth);
        var compact = remaining < CampusStyle.Number("size", "accountNameMin");
        faceName.Visibility = compact ? Visibility.Collapsed : Visibility.Visible;
        faceName.MaxWidth = Math.Max(0, Math.Min(remaining, CampusStyle.Number("size", "accountNameMax")));
        faceRow.Spacing = compact ? 0 : 6;
        me.Padding = compact ? new Thickness(4, 0, 4, 0) : new Thickness(4, 0, 12, 0);
    }

    private void ShareSite()
    {
        var address = Product.Origin.TrimEnd('/') + "/";
        var url = Kit.Field(address, "", "StuDev 官网链接");
        url.IsReadOnly = true;
        var status = Kit.Text("", Role.Caption, "muted", wrap: true);
        var copy = Kit.Action("复制链接", () =>
        {
            var package = new Windows.ApplicationModel.DataTransfer.DataPackage();
            package.SetText(address);
            try
            {
                Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(package);
                status.Text = "链接已复制";
            }
            catch (System.Runtime.InteropServices.COMException)
            {
                url.Focus(FocusState.Programmatic); url.SelectAll();
                status.Text = "已选中链接，可手动复制";
            }
        }, go: true);
        var content = Kit.Column(12, url, copy, status);
        Sheet("分享 StuDev", content, 420);
    }

    private void ThemeButton()
    {
        var current = Me.Appearance.Current;
        var names = new[] { "跟随系统", "浅色", "深色" };
        var label = $"外观：{names[current]}（点击切换为{names[(current + 1) % 3]}）";
        AutomationProperties.SetName(themeToggle, label);
        ToolTipService.SetToolTip(themeToggle, label);
        if (current == 0) themeToggle.Content = Kit.LineIcon(PersonalMenu.Find("profile", "appearance").Icon);
        else
        {
            var data = current == 1
                ? "M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2ZM12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6"
                : "M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a7.8 7.8 0 1 0 10 10Z";
            themeToggle.Content = Kit.Icon(data, 18, "muted", 24, 1.6);
        }
    }

    internal void Tabs()
    {
        nav.Children.Clear();
        var entries = Me.PrimaryTabs.Visible().ToArray();
        if (entries.Length == 1 && shown == entries[0].Key) { AccountWidth(); return; }
        foreach (var (key, label, icon) in entries)
        {
            var on = key == shown;
            var tone = on ? "brand" : "muted";
            var words = Kit.Text(label, Role.Label, tone, bold: on); words.FontSize = 14; words.VerticalAlignment = VerticalAlignment.Center;
            var glyph = Kit.LineIcon(icon, 17, tone); glyph.Margin = new Thickness(0, 1, 0, 0);
            var content = Kit.Line(6, glyph, words);
            content.VerticalAlignment = VerticalAlignment.Center;
            var tap = new Tap(Paint.Clear, Paint.Brush("surfaceSunken")) { Content = content, Padding = new Thickness(12, 0, 12, 0), Height = 34, CornerRadius = new CornerRadius(8), VerticalAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(tap, label); AutomationProperties.SetAutomationId(tap, key);
            AutomationProperties.SetItemStatus(tap, on ? "当前页面" : "");
            ToolTipService.SetToolTip(tap, label);
            tap.Click += (_, _) =>
            {
                if (key is "forms" or "club") App.OpenLink($"/{key}/");
                else Open(key);
            };
            nav.Children.Add(tap);
        }
        AccountWidth();
    }

    private void Turned()
    {
        Paint.Turn(root.ActualTheme == ElementTheme.Dark);
        Face();
        ThemeButton();
        var bar = AppWindow.TitleBar;
        bar.ButtonBackgroundColor = Paint.Clear.Color; bar.ButtonInactiveBackgroundColor = Paint.Clear.Color;
        bar.ButtonForegroundColor = Paint.Of("ink", Paint.Dark); bar.ButtonInactiveForegroundColor = Paint.Of("faint", Paint.Dark);
        bar.ButtonHoverBackgroundColor = Paint.Of("surface", Paint.Dark); bar.ButtonHoverForegroundColor = Paint.Of("ink", Paint.Dark);
        bar.ButtonPressedBackgroundColor = Paint.Of("line", Paint.Dark); bar.ButtonPressedForegroundColor = Paint.Of("ink", Paint.Dark);
    }
    public void Apply(ElementTheme theme) { root.RequestedTheme = theme; Turned(); }

    /** Shown and brought forward, from the tray, the card or a reminder. */
    public void Bring()
    {
        AppWindow.Show();
        if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized } presenter) presenter.Restore();
        Activate();
    }

    private void Inset()
    {
        var scale = root.XamlRoot?.RasterizationScale ?? 1;
        if (AppWindow.TitleBar.RightInset > 0) inset.Width = new GridLength(AppWindow.TitleBar.RightInset / scale);
        AccountWidth();
    }

    private void Place()
    {
        var display = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Nearest);
        var scale = Dpi(WinRT.Interop.WindowNative.GetWindowHandle(this)) / 96.0;
        var width = (int)Math.Min(display.WorkArea.Width * .92, 1280 * scale);
        var height = (int)Math.Min(display.WorkArea.Height * .92, 880 * scale);
        AppWindow.MoveAndResize(new Windows.Graphics.RectInt32(display.WorkArea.X + (display.WorkArea.Width - width) / 2,
            display.WorkArea.Y + (display.WorkArea.Height - height) / 2, width, height));
        root.Loaded += (_, _) => { Inset(); Turned(); root.XamlRoot.Changed += (_, _) => Inset(); };
    }
    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetDpiForWindow")]
    private static extern uint Dpi(IntPtr window);
}

/** An entry whose page is still being made. */
public sealed partial class Later : Screen
{
    public Later(string name)
    {
        var words = Kit.Text($"{name}正在做", Role.Heading, "muted");
        words.HorizontalAlignment = HorizontalAlignment.Center; words.VerticalAlignment = VerticalAlignment.Center;
        Children.Add(words);
    }
}
