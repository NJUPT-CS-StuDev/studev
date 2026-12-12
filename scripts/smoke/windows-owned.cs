using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class Owned {
    [StructLayout(LayoutKind.Sequential)] public struct Bounds { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", SetLastError = true)] static extern bool GetWindowRect(IntPtr window, out Bounds bounds);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr context, uint flags);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Pt point);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr parent, Pt point, uint options);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct Pt { public int X, Y; public Pt(int x, int y) { X=x; Y=y; } }
    static IntPtr Pack(int x, int y) => new IntPtr((x & 0xFFFF) | (y << 16));
    public static void Mouse(IntPtr window, int x, int y, uint message, int flags) {
        var result = window;
        for (int i = 0; i < 8; ++i) {
            var client = new Pt(x, y);
            ScreenToClient(result, ref client);
            var child = ChildWindowFromPointEx(result, client, 3);
            if (child == IntPtr.Zero || child == result || Owner(child) != Owner(window)) break;
            result = child;
        }
        var local = new Pt(x, y);
        ScreenToClient(result, ref local);
        if (!PostMessageW(result, message, new IntPtr(flags), message == 0x020A ? Pack(x, y) : Pack(local.X, local.Y)))
            throw new InvalidOperationException("Cannot queue input for the owned window.");
    }
    delegate bool Each(IntPtr window, IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr context);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);
    public static uint Owner(IntPtr window) { GetWindowThreadProcessId(window, out var process); return process; }
    // A test instance stays behind the user's work and outside the taskbar; all input uses its own UIA provider.
    public static void ShowForTest(IntPtr window) {
        var style = GetWindowLongPtr(window, -20).ToInt64();
        SetWindowLongPtr(window, -20, new IntPtr((style & ~0x40000L) | 0x80L | 0x08000000L));
        ShowWindow(window, 4);
        SetWindowPos(window, new IntPtr(1), 0, 0, 0, 0, 0x33);
    }
    // Match the app manifest. GetWindowRect is virtualized for the caller, not the target.
    static IntPtr UsePhysicalPixels() {
        var previous = SetThreadDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2
        if (previous == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        return previous;
    }
    static Bounds Read(IntPtr window, uint process) {
        if (process == 0 || Owner(window) != process) throw new InvalidOperationException("lost the owned test window");
        if (!GetWindowRect(window, out var bounds)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return bounds;
    }
    public static Bounds CaptureBounds(IntPtr window, uint process) {
        var previous = UsePhysicalPixels();
        try { return Read(window, process); }
        finally { SetThreadDpiAwarenessContext(previous); }
    }
    public static string ResizeForTest(IntPtr window, uint process, int width, int height) {
        var previous = UsePhysicalPixels();
        try {
            var timer = Stopwatch.StartNew();
            var target = new TestViewport(width, height);
            for (;;) {
                var r = Read(window, process);
                switch (target.Observe(timer.ElapsedMilliseconds, GetDpiForWindow(window), r.Right - r.Left, r.Bottom - r.Top)) {
                    case TestViewport.Step.Ready: return target.ToString();
                    case TestViewport.Step.Request:
                        // Queue on the owning thread, without activation, a move, Z-order change or work-area clipping.
                        const uint flags = 0x4000 | 0x400 | 0x10 | 0x4 | 0x2;
                        if (!SetWindowPos(window, IntPtr.Zero, 0, 0, target.Width, target.Height, flags))
                            throw new Win32Exception(Marshal.GetLastWin32Error(), "cannot resize the owned test window: " + target);
                        break;
                }
                Thread.Sleep(40);
            }
        } finally { SetThreadDpiAwarenessContext(previous); }
    }
    // A desktop widget belongs to the desktop's icon view, so it sits outside the automation tree's desktop children.
    public static List<IntPtr> Of(uint process, string title) {
        var found = new List<IntPtr>();
        EnumWindows((window, _) => { GetWindowThreadProcessId(window, out var owner); var text = new StringBuilder(128); GetWindowTextW(window, text, 128); if (owner == process && text.ToString() == title) found.Add(window); return true; }, IntPtr.Zero);
        return found;
    }
}

/** Validate the outer window in physical pixels, retaining the requested DIPs across monitor changes. */
public sealed class TestViewport(int widthDip, int heightDip) {
    public enum Step { Request, Pending, Ready }
    public int Width { get; private set; }
    public int Height { get; private set; }
    uint dpi;
    int width, height, requests;
    long nextRequest, stableSince = -1;

    public Step Observe(long ms, uint currentDpi, int w, int h) {
        if (currentDpi == 0) throw new InvalidOperationException("cannot read the owned test window DPI");
        if (dpi != currentDpi) {
            dpi = currentDpi;
            Width = (int)Math.Round(widthDip * dpi / 96d);
            Height = (int)Math.Round(heightDip * dpi / 96d);
            stableSince = -1;
            nextRequest = 0;
        }
        width = w; height = h;
        if (ms >= 5000) throw new TimeoutException("the owned test window did not reach its requested size: " + this);
        if (w == Width && h == Height) {
            // A startup placement or DPI notification may supersede even a matching first read.
            if (stableSince < 0) stableSince = ms;
            return ms - stableSince >= 100 ? Step.Ready : Step.Pending;
        }
        stableSince = -1;
        if (ms < nextRequest) return Step.Pending;
        nextRequest = ms + 250;
        requests++;
        return Step.Request;
    }

    public override string ToString() =>
        $"viewport {widthDip}x{heightDip} DIP at {dpi} DPI: requested {Width}x{Height}px, observed {width}x{height}px, requests {requests}";
}
