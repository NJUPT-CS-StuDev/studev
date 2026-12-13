using System.Text.Json;
using System.Runtime.InteropServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using StuDev.Ui;

namespace StuDev.World;

internal static class WorldCopy
{
    private static readonly JsonElement Words = Load();

    private static JsonElement Load()
    {
        using var document = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "design", "strings.json")));
        return document.RootElement.GetProperty("world").Clone();
    }

    public static string Get(string key) => Words.GetProperty(key).GetString()!;
}

/** The game and the original native map share an entry, not a rendering surface. */
public sealed partial class WorldGameScreen : Screen
{
    private readonly Grid contents = new();
    private readonly RadioButton gameChoice = new() { Content = WorldCopy.Get("game"), GroupName = "world-mode" };
    private readonly RadioButton mapChoice = new() { Content = WorldCopy.Get("map"), GroupName = "world-mode" };
    private readonly WorldGame game = new();
    private readonly Tap fullscreen;
    private Map.MapScreen? map;
    private bool mapSelected, active;

    public WorldGameScreen()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition());
        fullscreen = Kit.Action(WorldCopy.Get("enterFullscreen"), ToggleFullscreen);
        AutomationProperties.SetAutomationId(fullscreen, "world-fullscreen");
        var modes = Kit.Line(12, gameChoice, mapChoice, fullscreen);
        UpdateFullscreenButton();
        modes.Margin = new Thickness(16, 4, 16, 4);
        Children.Add(modes);
        Grid.SetRow(contents, 1); Children.Add(contents);
        AutomationProperties.SetAutomationId(gameChoice, "world-game");
        AutomationProperties.SetAutomationId(mapChoice, "world-map");
        gameChoice.IsChecked = true;
        gameChoice.Checked += (_, _) => Select(false);
        mapChoice.Checked += (_, _) => Select(true);
        contents.Children.Add(game);
        Loaded += (_, _) => game.Show(active && !mapSelected);
        Unloaded += (_, _) => { ExitFullscreen(); game.Show(false); };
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
        string label = WorldCopy.Get(App.Window?.WorldFullscreen == true ? "exitFullscreen" : "enterFullscreen");
        ((TextBlock)fullscreen.Content).Text = label;
        AutomationProperties.SetName(fullscreen, label);
        AutomationProperties.SetAcceleratorKey(fullscreen, "F11");
        ToolTipService.SetToolTip(fullscreen, $"{label} (F11)");
    }

    private void Select(bool nativeMap, object? argument = null)
    {
        if (nativeMap) ExitFullscreen();
        mapSelected = nativeMap;
        fullscreen.Visibility = nativeMap ? Visibility.Collapsed : Visibility.Visible;
        gameChoice.IsChecked = !nativeMap; mapChoice.IsChecked = nativeMap;
        game.Visibility = nativeMap ? Visibility.Collapsed : Visibility.Visible;
        game.Show(!nativeMap && active && IsLoaded);
        if (nativeMap)
        {
            map ??= new Map.MapScreen();
            if (!contents.Children.Contains(map)) contents.Children.Add(map);
            map.Shown(argument);
        }
        else if (map != null)
            contents.Children.Remove(map); // Detach the native render surface as the original shell did.
    }

    internal void Leave()
    {
        active = false; ExitFullscreen(); game.Show(false);
        if (map != null) contents.Children.Remove(map);
    }

    public override void Shown(object? argument)
    {
        active = true;
        // Old timetable, search and /map/ links still target the native map directly.
        if (argument is Uri address && address.AbsolutePath.TrimEnd('/') == "/world") Select(false);
        else if (argument != null) Select(true, argument);
        else Select(mapSelected);
    }
}

internal sealed partial class WorldGame : Grid
{
    // Keep in step with nextProbe in Android. HTML arrival alone does not open the input gate.
    private const string NextWorldProbe = """
        (() => {
            if (globalThis.isSecureContext !== true) return 'unsupported';
            const world = document.querySelector('[data-world-next]');
            const canvas = world?.querySelector('canvas');
            const status = world?.querySelector('[data-status]');
            if (!canvas || !status) return 'failed';
            if (!status.hidden) return status.textContent === world.dataset.failure ? 'failed' : 'loading';
            const eye = world.dataset.eye?.split(',');
            return canvas.width > 0 && canvas.height > 0 && eye?.length === 3 &&
                eye.every(value => value.trim() && Number.isFinite(Number(value))) ? 'ready' : 'loading';
        })()
        """;
    private static readonly TimeSpan PreviewWait = TimeSpan.FromSeconds(30);
    private bool NextWorld => address.AbsolutePath == "/world/next/";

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
        retry = Kit.Action(WorldCopy.Get("retry"), () => {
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
            && string.IsNullOrEmpty(preview.UserInfo) && WorldDocument.IsSelectable(preview.AbsolutePath)
            && ((preview.IsLoopback && preview.Scheme == Uri.UriSchemeHttp) || WorldDocument.SameOrigin(new Uri(Product.Origin), preview)))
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

    private bool SamePage(string? value) => WorldDocument.Allows(address, value);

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
        status.Text = WorldCopy.Get(key);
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
                if (NextWorld && !ready) { DropBrowser(); return; } // Restart incomplete preview on re-entry.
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
                ulong navigationId = 0;
                var previewClock = new System.Diagnostics.Stopwatch();
                core.NavigationStarting += async (_, args) => {
                    if (!SamePage(args.Uri)) { args.Cancel = true; return; }
                    if (!NextWorld || (previewClock.IsRunning && args.NavigationId == navigationId)) return;
                    ulong started = navigationId = args.NavigationId;
                    ready = false; Notice("loading");
                    previewClock.Restart();
                    // Bound the whole preview, even before NavigationCompleted or script results.
                    await Task.Delay(PreviewWait);
                    if (web == w && navigationId == started && !ready) Problem(w, "loadError");
                };
                core.ProcessFailed += (_, _) => DispatcherQueue.TryEnqueue(() => Problem(w, "loadError"));
                core.NavigationCompleted += async (sender, args) => {
                    bool Current() => web == w && (!NextWorld || navigationId == args.NavigationId);
                    if (!Current()) return;
                    if (!args.IsSuccess || args.HttpStatusCode >= 400) { Problem(w, "loadError"); return; }
                    try
                    {
                        if (NextWorld)
                        {
                            while (Current())
                            {
                                var remaining = PreviewWait - previewClock.Elapsed;
                                if (remaining <= TimeSpan.Zero) { Problem(w, "loadError"); return; }
                                var phase = await w.ExecuteScriptAsync(NextWorldProbe).WaitAsync(remaining);
                                if (!Current()) return;
                                if (phase == "\"ready\"") break;
                                if (phase == "\"unsupported\"") { Problem(w, "unsupported"); return; }
                                if (phase != "\"loading\"") { Problem(w, "loadError"); return; }
                                await Task.Delay(150);
                            }
                        }
                        else
                        {
                            var result = await w.ExecuteScriptAsync("!!(globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function' && typeof WebAssembly?.Suspending === 'function' && typeof WebAssembly?.promising === 'function')");
                            if (!Current()) return;
                            if (result != "true") { Problem(w, "unsupported"); return; }
                        }
                        if (!Current()) return;
                        ready = true; notice.Visibility = Visibility.Collapsed;
                        browserSlot.Opacity = 1; browserSlot.IsHitTestVisible = true;
                        if (!wanted) _ = SyncAsync();
                    }
                    catch (Exception) { if (Current()) Problem(w, "loadError"); }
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
