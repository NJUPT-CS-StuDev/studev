using System.Diagnostics;
using System.Text.Json;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using StuDev.Map;

namespace StuDev.PanelProbe;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        Application Launch()
        {
            if (args is ["--walk", var campus, var scenario, var output])
                return new WalkingProbe(Path.GetFullPath(campus), Path.GetFullPath(scenario), Path.GetFullPath(output));
            if (args is [var folder, var camera, var receipt])
                return new Probe(Path.GetFullPath(folder), Path.GetFullPath(camera), Path.GetFullPath(receipt));
            Environment.ExitCode = 2;
            throw new ArgumentException("Expected a scene probe or a walking probe.");
        }
        if (args.Length != 3 && args is not ["--walk", _, _, _]) { Environment.ExitCode = 2; return; }
        WinRT.ComWrappersSupport.InitializeComWrappers();
        Application.Start(start =>
        {
            SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(DispatcherQueue.GetForCurrentThread()));
            _ = Launch();
        });
    }

    private sealed class Probe(string folder, string camera, string receipt) : Application
    {
        private readonly Stopwatch clock = Stopwatch.StartNew();
        private Window? window;
        private SwapChainPanel? panel;
        private TwinPanelRenderer? renderer;
        private DispatcherQueueTimer? timer;
        private byte[] manifest = [], pack = [];
        private TwinPanelRenderer.View view;
        private bool resized;
        private double firstFrame;
        private long initialWidth;

        protected override void OnLaunched(LaunchActivatedEventArgs args)
        {
            try
            {
                manifest = File.ReadAllBytes(Path.Combine(folder, "manifest.json"));
                pack = File.ReadAllBytes(Path.Combine(folder, "twin.pack"));
                using var cameraJson = JsonDocument.Parse(File.ReadAllBytes(camera));
                var p = cameraJson.RootElement.GetProperty("position");
                var q = cameraJson.RootElement.GetProperty("quaternion");
                view = new TwinPanelRenderer.View { X = p[0].GetSingle(), Y = p[1].GetSingle(), Z = p[2].GetSingle(),
                    Qx = q[0].GetSingle(), Qy = q[1].GetSingle(), Qz = q[2].GetSingle(), Qw = q[3].GetSingle(),
                    Fov = cameraJson.RootElement.GetProperty("fov_v_deg").GetSingle() };
                panel = new SwapChainPanel();
                window = new Window { Title = "StuDev campus presentation check", Content = panel };
                window.AppWindow.Resize(new Windows.Graphics.SizeInt32(960, 580));
                window.Closed += (_, _) => Stop();
                // A test desktop may not be the input desktop. Drive submissions
                // from its own dispatcher instead of assuming DWM frame callbacks.
                timer = panel.DispatcherQueue.CreateTimer();
                timer.Interval = TimeSpan.FromMilliseconds(20);
                timer.Tick += Frame;
                panel.Loaded += (_, _) => timer.Start();
                panel.SizeChanged += (_, _) => { if (renderer is not null) renderer.Resize(panel); };
                panel.CompositionScaleChanged += (_, _) => { if (renderer is not null) renderer.Resize(panel); };
                window.Activate();
            }
            catch (Exception e) { Fail(e); }
        }

        private void Frame(object? sender, object args)
        {
            try
            {
                if (clock.Elapsed > TimeSpan.FromSeconds(45)) throw new TimeoutException("No complete panel measurement.");
                if (panel is not { ActualWidth: > 1, ActualHeight: > 1 }) return;
                renderer ??= TwinPanelRenderer.Attach(panel, manifest, pack, view, "2026-09-21T12:00:00+08:00");
                if (!renderer.Present()) return;
                var stats = renderer.Stats();
                if (stats.Frames == 1)
                {
                    if (stats.Chunks != 0 || stats.Draws == 0) throw new InvalidDataException("The first submitted frame was not eager-only.");
                    firstFrame = clock.Elapsed.TotalMilliseconds;
                    initialWidth = (long)panel.ActualWidth;
                }
                if (!resized && stats.Chunks >= 2)
                {
                    resized = true;
                    window!.AppWindow.Resize(new Windows.Graphics.SizeInt32(800, 500));
                    renderer.SetTime("2026-09-21T20:00:00+08:00");
                    return;
                }
                if (!resized || stats.Chunks < 3 || stats.Frames < 10 || (long)panel.ActualWidth == initialWidth) return;
                uint? hit = null;
                for (var iy = 2; iy <= 8 && hit is null; ++iy)
                    for (var ix = 2; ix <= 8 && hit is null; ++ix)
                        hit = renderer.Pick(ix / 10f, iy / 10f);
                if (hit is null) throw new InvalidDataException("No canonical building could be picked in the fixture view.");
                File.WriteAllText(receipt, JsonSerializer.Serialize(new {
                    adapter = renderer.Adapter(), firstSubmitMs = firstFrame,
                    eagerChunks = 0, frames = stats.Frames, loadedChunks = stats.Chunks,
                    draws = stats.Draws, triangles = stats.Triangles, building = hit,
                    resized = true, nightSet = true, width = panel.ActualWidth,
                    height = panel.ActualHeight, dpiScaleX = panel.CompositionScaleX,
                    manifestBytes = manifest.Length, packBytes = pack.Length,
                }));
                Stop();
                Exit();
            }
            catch (Exception e) { Fail(e); }
        }

        private void Fail(Exception failure)
        {
            Environment.ExitCode = 1;
            File.WriteAllText(receipt, JsonSerializer.Serialize(new { error = failure.ToString() }));
            Stop();
            Exit();
        }

        private void Stop()
        {
            timer?.Stop();
            renderer?.Dispose();
            renderer = null;
        }
    }
}
