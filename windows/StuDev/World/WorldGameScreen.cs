using System.Runtime.InteropServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.World;

public sealed partial class WorldGameScreen : Screen
{
    private readonly Grid contents = new();
    private readonly Tap fullscreen;
    private readonly StackPanel gameTools;
    private Map.MapScreen? map;
    private WorldGame? game;
    private bool mapSelected = true, active;

    public WorldGameScreen()
    {
        fullscreen = Kit.Action(Copy.World("enterFullscreen"), ToggleFullscreen);
        AutomationProperties.SetAutomationId(fullscreen, "world-fullscreen");
        var back = Kit.Action(Copy.World("map"), () => Select(true));
        AutomationProperties.SetAutomationId(back, "world-map");
        gameTools = Kit.Line(8, back, fullscreen);
        gameTools.HorizontalAlignment = HorizontalAlignment.Left;
        gameTools.VerticalAlignment = VerticalAlignment.Top;
        gameTools.Margin = new Thickness(8);
        gameTools.Visibility = Visibility.Collapsed;
        // Put the native controls before the browser's accessibility tree and above its surface.
        Canvas.SetZIndex(gameTools, 1);
        Children.Add(gameTools);
        Children.Add(contents);
        UpdateFullscreenButton();
        Loaded += (_, _) => game?.Show(active && !mapSelected);
        Unloaded += (_, _) => { ExitFullscreen(); game?.Show(false); };
    }

    private void ChooseView()
    {
        var panel = Kit.Column(12);
        panel.Children.Add(Pages.SheetHead(Pages.SheetTitle(Copy.World("modeLabel")), () => App.Window?.Close()));
        panel.Children.Add(Kit.Row(Copy.World("map"), Kit.Text("当前", Role.Label, "brand"), () => App.Window?.Close()));
        var blocks = Kit.Action(Copy.World("game"), () => { App.Window?.Close(); Select(false); });
        AutomationProperties.SetAutomationId(blocks, "world-game");
        panel.Children.Add(blocks);
        panel.Children.Add(Kit.Text(Copy.World("experimental"), Role.Label, "muted"));
        App.Window?.Sheet(panel, 400);
    }

    internal bool CanToggleFullscreen => active && !mapSelected && IsLoaded && App.Window?.SheetOpen == false;

    internal void ToggleFullscreen()
    {
        if (!CanToggleFullscreen || App.Window is not { } shell) return;
        shell.SetWorldFullscreen(!shell.WorldFullscreen);
        UpdateFullscreenButton();
    }

    private void ExitFullscreen()
    {
        App.Window?.SetWorldFullscreen(false);
        UpdateFullscreenButton();
    }

    private void UpdateFullscreenButton()
    {
        string label = Copy.World(App.Window?.WorldFullscreen == true ? "exitFullscreen" : "enterFullscreen");
        ((TextBlock)fullscreen.Content).Text = label;
        AutomationProperties.SetName(fullscreen, label);
        AutomationProperties.SetAcceleratorKey(fullscreen, "F11");
        ToolTipService.SetToolTip(fullscreen, $"{label} (F11)");
    }

    private void Select(bool nativeMap, object? argument = null)
    {
        if (nativeMap) ExitFullscreen();
        mapSelected = nativeMap;
        gameTools.Visibility = nativeMap ? Visibility.Collapsed : Visibility.Visible;
        if (nativeMap)
        {
            game?.Show(false);
            if (game != null) game.Visibility = Visibility.Collapsed;
            map ??= new Map.MapScreen(ChooseView);
            if (!contents.Children.Contains(map)) contents.Children.Add(map);
            map.Shown(argument);
        }
        else
        {
            if (map != null) contents.Children.Remove(map);
            if (game == null) { game = new WorldGame(); contents.Children.Add(game); }
            game.Visibility = Visibility.Visible;
            game.Show(active && IsLoaded);
        }
    }

    internal void Leave()
    {
        active = false; ExitFullscreen(); game?.Show(false);
        if (map != null) contents.Children.Remove(map);
    }

    public override void Shown(object? argument)
    {
        active = true;
        Select(argument is not Uri address || address.AbsolutePath.TrimEnd('/') != "/world", argument);
    }
}

internal sealed partial class WorldGame : Grid
{
    private readonly Grid browserSlot = new();
    private readonly StackPanel notice = Kit.Column(12);
    private readonly TextBlock status = Kit.Text("", Role.Body, "muted", wrap: true);
    private readonly Tap retry;
    private readonly Uri address = WorldAddress();
    private WebView2? web, awaitingViewport;
    private bool wanted, failed, ready;
    private readonly SemaphoreSlim gate = new(1);

    internal WorldGame()
    {
        Children.Add(browserSlot);
        notice.HorizontalAlignment = HorizontalAlignment.Center;
        notice.VerticalAlignment = VerticalAlignment.Center;
        notice.Margin = new Thickness(16);
        retry = Kit.Action(Copy.World("retry"), () => {
            DropBrowser(); failed = false; Notice("loading"); _ = SyncAsync();
        });
        retry.HorizontalAlignment = HorizontalAlignment.Center;
        notice.Children.Add(status); notice.Children.Add(retry); Children.Add(notice);
        AutomationProperties.SetAutomationId(status, "world-game-status");
        Notice("loading");
    }

    private static Uri WorldAddress()
    {
#if DEBUG
        // An explicit preview is limited to the loopback device or the first-party HTTPS origin.
        if (Uri.TryCreate(Environment.GetEnvironmentVariable("STUDEV_WORLD_PREVIEW_URL"), UriKind.Absolute, out var preview)
            && string.IsNullOrEmpty(preview.UserInfo) && preview.AbsolutePath == "/world/"
            && ((preview.IsLoopback && preview.Scheme == Uri.UriSchemeHttp) || new Uri(Product.Origin).IsBaseOf(preview)))
            return AppViewport(preview);
#endif
        return new Uri(new Uri(Product.Origin), "/world/?embed=app");
    }

    private static Uri AppViewport(Uri uri)
    {
        // Keep debug arrival targets and fragments; one presentation marker in both builds.
        var query = System.Web.HttpUtility.ParseQueryString(uri.Query);
        query.Set("embed", "app");
        return new UriBuilder(uri) { Query = query.ToString() }.Uri;
    }

    private void NavigateWhenArranged(WebView2 w)
    {
        // Adding a controller to a Grid doesn't mean the first layout pass has
        // happened. Keep the slot stretched (loading notice is an overlay) and
        // wait for a real visible extent. Layout changes never reload a live game.
        if (web != w || awaitingViewport != w || !wanted || !IsLoaded || !w.IsLoaded ||
            Visibility != Visibility.Visible || w.Visibility != Visibility.Visible ||
            w.ActualWidth <= 0 || w.ActualHeight <= 0) return;
        awaitingViewport = null;
        try { w.CoreWebView2.Navigate(address.AbsoluteUri); }
        catch (Exception) { Problem(w, "loadError"); }
    }

    private bool SamePage(string? value) => Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && string.IsNullOrEmpty(uri.UserInfo) && uri.Scheme == address.Scheme && uri.Authority == address.Authority
        && uri.AbsolutePath.TrimEnd('/') == "/world";

    [System.Diagnostics.Conditional("DEBUG")]
    private static void Observe(string state, bool suspended)
    {
        // Optional test receipt from the owned profile; no URLs, messages, page contents or identities.
        if (Environment.GetEnvironmentVariable("STUDEV_WORLD_SMOKE") != "1" ||
            Environment.GetEnvironmentVariable("STUDEV_DATA_DIR") is not { Length: > 0 } dir) return;
        try { File.AppendAllText(Path.Combine(dir, "world-lifecycle.tsv"), $"{DateTime.UtcNow:O}\t{state}\t{suspended}\n"); }
        catch (IOException) { } // Diagnostics must not change game behavior.
    }

    private void Notice(string key)
    {
        status.Text = Copy.World(key);
        retry.Visibility = key == "loading" ? Visibility.Collapsed : Visibility.Visible;
        notice.Visibility = Visibility.Visible;
        browserSlot.Opacity = 0; browserSlot.IsHitTestVisible = false;
    }

    private void DropBrowser()
    {
        var old = web; web = awaitingViewport = null; ready = false;
        if (old == null) return;
        old.Close(); browserSlot.Children.Remove(old);
    }

    private void Problem(WebView2? source, string key)
    {
        if (source != web) return;
        failed = true; DropBrowser(); Notice(key);
    }

    internal void Show(bool active)
    {
        if (active == wanted) return;
        wanted = active;
        if (web != null && !active) web.Visibility = Visibility.Collapsed;
        _ = SyncAsync();
    }

    // All asynchronous visibility transitions are serialized. A late suspend can never win over a newer resume.
    private async Task SyncAsync()
    {
        await gate.WaitAsync();
        try
        {
            if (failed) return;
            if (!wanted)
            {
                var w = web;
                if (w?.CoreWebView2 is not { } core) return;
                w.Visibility = Visibility.Collapsed;
                if (core.IsSuspended) return;
                if (ready) await w.ExecuteScriptAsync(@"document.exitPointerLock?.(); document.activeElement?.blur?.(); window.dispatchEvent(new CustomEvent('studev:world-visibility',{detail:{active:false}}));");
                for (var i = 0; !wanted && i < 3; i++)
                {
                    // WinUI updates the underlying controller visibility asynchronously after collapse.
                    await Task.Delay(32 * (i + 1));
                    if (wanted) return;
                    try { if (core.IsSuspended || await core.TrySuspendAsync()) { Observe("hidden", core.IsSuspended); return; } }
                    catch (COMException) when (i < 2) { }
                }
                if (!wanted) { Observe("released", false); DropBrowser(); } // Do not keep computing in an unsuspendable hidden renderer.
                return;
            }

            if (web is null)
            {
                Notice("loading");
                var w = new WebView2();
                web = w;
                w.Loaded += (_, _) => NavigateWhenArranged(w);
                w.SizeChanged += (_, _) => NavigateWhenArranged(w);
                browserSlot.Children.Add(w);
                AutomationProperties.SetAutomationId(w, "world-webview");
                await w.EnsureCoreWebView2Async();
                if (web != w) return;
                var core = w.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.IsWebMessageEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.NewWindowRequested += (_, args) => args.Handled = true;
                core.PermissionRequested += (_, args) => args.State = Microsoft.Web.WebView2.Core.CoreWebView2PermissionState.Deny;
                core.NavigationStarting += (_, args) => { if (!SamePage(args.Uri)) args.Cancel = true; };
                core.ProcessFailed += (_, _) => DispatcherQueue.TryEnqueue(() => Problem(w, "loadError"));
                core.NavigationCompleted += async (sender, args) => {
                    if (web != w) return;
                    if (!args.IsSuccess || args.HttpStatusCode >= 400) { Problem(w, "loadError"); return; }
                    try
                    {
                        var result = await w.ExecuteScriptAsync("!!(globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function' && typeof WebAssembly?.Suspending === 'function' && typeof WebAssembly?.promising === 'function')");
                        if (web != w) return;
                        if (result != "true") { Problem(w, "unsupported"); return; }
                        ready = true; notice.Visibility = Visibility.Collapsed;
                        browserSlot.Opacity = 1; browserSlot.IsHitTestVisible = true;
                        if (!wanted) _ = SyncAsync();
                    }
                    catch (Exception) { Problem(w, "loadError"); }
                };
                awaitingViewport = w;
                NavigateWhenArranged(w);
            }
            else if (web.CoreWebView2 is { } core)
            {
                core.Resume(); Observe("visible", core.IsSuspended);
                web.Visibility = Visibility.Visible;
                NavigateWhenArranged(web);
                if (ready) await web.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('studev:world-visibility',{detail:{active:true}}));");
            }
        }
        catch (Exception)
        {
            // Missing runtime, initialization failures and a hidden renderer lost during suspension are recoverable.
            if (wanted) Problem(web, web?.CoreWebView2 == null ? "unsupported" : "loadError");
            else DropBrowser();
        }
        finally { gate.Release(); }
    }
}
