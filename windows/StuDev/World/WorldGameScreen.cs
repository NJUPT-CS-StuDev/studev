using System.Text.Json;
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
    private Map.MapScreen? map;
    private bool mapSelected;

    public WorldGameScreen()
    {
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition());
        var modes = Kit.Line(12, gameChoice, mapChoice);
        modes.Margin = new Thickness(16, 4, 16, 4);
        Children.Add(modes);
        Grid.SetRow(contents, 1); Children.Add(contents);
        AutomationProperties.SetAutomationId(gameChoice, "world-game");
        AutomationProperties.SetAutomationId(mapChoice, "world-map");
        gameChoice.IsChecked = true;
        gameChoice.Checked += (_, _) => Select(false);
        mapChoice.Checked += (_, _) => Select(true);
        contents.Children.Add(game);
        Loaded += (_, _) => game.Show(!mapSelected);
        Unloaded += (_, _) => game.Show(false);
    }

    private void Select(bool nativeMap, object? argument = null)
    {
        mapSelected = nativeMap;
        gameChoice.IsChecked = !nativeMap; mapChoice.IsChecked = nativeMap;
        game.Show(!nativeMap && IsLoaded);
        game.Visibility = nativeMap ? Visibility.Collapsed : Visibility.Visible;
        if (nativeMap)
        {
            map ??= new Map.MapScreen();
            if (!contents.Children.Contains(map)) contents.Children.Add(map);
            map.Shown(argument);
        }
        else if (map != null)
            contents.Children.Remove(map); // Detach the native render surface as the original shell did.
    }

    public override void Shown(object? argument)
    {
        // Old timetable, search and /map/ links still target the native map directly.
        if (argument is Uri address && address.AbsolutePath.TrimEnd('/') == "/world") Select(false);
        else if (argument != null) Select(true, argument);
        else Select(mapSelected);
    }
}

internal sealed partial class WorldGame : Grid
{
    private readonly Grid browserSlot = new();
    private readonly StackPanel notice = Kit.Column(12);
    private readonly TextBlock status = Kit.Text("", Role.Body, "muted", wrap: true);
    private readonly Tap retry;
    private readonly Uri address = WorldAddress();
    private WebView2? web;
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
            && string.IsNullOrEmpty(preview.UserInfo) && preview.AbsolutePath == "/world/"
            && ((preview.IsLoopback && preview.Scheme == Uri.UriSchemeHttp) || new Uri(Product.Origin).IsBaseOf(preview)))
            return preview;
#endif
        return new Uri(new Uri(Product.Origin), "/world/");
    }

    private bool SamePage(string? value) => Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && string.IsNullOrEmpty(uri.UserInfo) && uri.Scheme == address.Scheme && uri.Authority == address.Authority
        && (uri.AbsolutePath == "/world" || uri.AbsolutePath.StartsWith("/world/", StringComparison.Ordinal));

    private void Notice(string key)
    {
        status.Text = WorldCopy.Get(key);
        retry.Visibility = key == "loading" ? Visibility.Collapsed : Visibility.Visible;
        notice.Visibility = Visibility.Visible;
        browserSlot.Opacity = 0; browserSlot.IsHitTestVisible = false;
    }

    private void DropBrowser()
    {
        var old = web; web = null; ready = false;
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
                if (!wanted && !await core.TrySuspendAsync() && !wanted) DropBrowser(); // Never leave a hidden engine running.
                return;
            }

            if (web is null)
            {
                Notice("loading");
                var w = new WebView2();
                web = w; browserSlot.Children.Add(w);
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
                core.Navigate(address.AbsoluteUri);
            }
            else if (web.CoreWebView2 is { } core)
            {
                core.Resume();
                web.Visibility = Visibility.Visible;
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
