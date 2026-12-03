using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.UI.Xaml.Controls;

namespace StuDev.Map;

// NativeAOT-safe binding for the shared Windows renderer. WinUI owns the panel
// and all calls to it; the DLL owns the DX12 device and presentation resources.
internal sealed unsafe partial class TwinPanelRenderer : IDisposable
{
    private const string Library = "twinview_native";
    private static readonly Guid PanelNative = new("63aad0b8-7c24-40ff-85a8-640d944cc325");
    private nint handle;

    [StructLayout(LayoutKind.Sequential)]
    internal struct FrameStats
    {
        public ulong Frames;
        public ulong Triangles;
        public uint Chunks;
        public uint Draws;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct View
    {
        public float X, Y, Z;
        public float Qx, Qy, Qz, Qw;
        public float Fov;
    }

    private TwinPanelRenderer(nint handle) => this.handle = handle;

    internal static TwinPanelRenderer Attach(SwapChainPanel panel, ReadOnlySpan<byte> manifest, ReadOnlySpan<byte> pack, View firstView, string iso8601)
    {
        if (!panel.DispatcherQueue.HasThreadAccess) throw new InvalidOperationException("The panel belongs to another thread.");
        if (AbiVersion() != 1) throw new InvalidOperationException("Unsupported campus renderer ABI.");
        var (width, height, scaleX, scaleY) = Dimensions(panel);
        var iinspectable = ((WinRT.IWinRTObject)panel).NativeObject.ThisPtr;
        Marshal.ThrowExceptionForHR(Marshal.QueryInterface(iinspectable, in PanelNative, out var native));
        try
        {
            var time = Encoding.UTF8.GetBytes(iso8601);
            fixed (byte* layout = manifest)
            fixed (byte* content = pack)
            fixed (byte* clock = time)
            {
                var session = Create(native, layout, (nuint)manifest.Length, content, (nuint)pack.Length, width, height, scaleX, scaleY, &firstView, clock, (nuint)time.Length);
                return session == 0 ? throw Error() : new TwinPanelRenderer(session);
            }
        }
        finally { Marshal.Release(native); }
    }

    internal void Resize(SwapChainPanel panel)
    {
        var (width, height, scaleX, scaleY) = Dimensions(panel);
        Check(ResizeNative(handle, width, height, scaleX, scaleY));
    }

    private static (uint Width, uint Height, float ScaleX, float ScaleY) Dimensions(SwapChainPanel panel)
    {
        var sx = panel.CompositionScaleX;
        var sy = panel.CompositionScaleY;
        return ((uint)Math.Max(1, Math.Round(panel.ActualWidth * sx)), (uint)Math.Max(1, Math.Round(panel.ActualHeight * sy)), sx, sy);
    }

    internal bool Present() => Check(PresentNative(handle)) == 1;
    internal FrameStats Stats() { Check(StatsNative(handle, out var stats)); return stats; }
    internal uint? Pick(float x, float y) { Check(PickNative(handle, x, y, out var id)); return id == uint.MaxValue ? null : id; }
    internal void SetView(View view) => Check(SetViewNative(handle, &view));

    internal void SetTime(string iso8601)
    {
        var text = Encoding.UTF8.GetBytes(iso8601);
        fixed (byte* data = text) Check(SetTimeNative(handle, data, (nuint)text.Length));
    }

    internal void SetLights(ReadOnlySpan<uint> rooms)
    {
        fixed (uint* data = rooms) Check(SetLightsNative(handle, data, (nuint)rooms.Length));
    }

    internal void SetWalkWorld(ReadOnlySpan<byte> entities, ReadOnlySpan<byte> model, ReadOnlySpan<byte> network)
    {
        fixed (byte* e = entities)
        fixed (byte* m = model)
        fixed (byte* n = network)
            Check(SetWalkWorldNative(handle, e, (nuint)entities.Length, m, (nuint)model.Length, n, (nuint)network.Length));
    }

    internal void Command(JsonObject command)
    {
        var bytes = Encoding.UTF8.GetBytes(command.ToJsonString());
        fixed (byte* data = bytes) Check(CommandNative(handle, data, (nuint)bytes.Length));
    }

    internal JsonElement Query(JsonObject query, int capacity)
    {
        var bytes = Encoding.UTF8.GetBytes(query.ToJsonString());
        var buffer = System.Buffers.ArrayPool<byte>.Shared.Rent(Math.Clamp(capacity, 16384, 1024 * 1024));
        try
        {
            nuint count;
            fixed (byte* data = bytes)
            {
                fixed (byte* result = buffer) count = QueryNative(handle, data, (nuint)bytes.Length, result, (nuint)buffer.Length);
                if (count == 0) throw Error();
                if (count > (nuint)buffer.Length)
                {
                    var larger = System.Buffers.ArrayPool<byte>.Shared.Rent(checked((int)count));
                    System.Buffers.ArrayPool<byte>.Shared.Return(buffer);
                    buffer = larger;
                    fixed (byte* result = buffer) count = QueryNative(handle, data, (nuint)bytes.Length, result, (nuint)buffer.Length);
                    if (count == 0 || count > (nuint)buffer.Length) throw Error();
                }
            }
            using var json = JsonDocument.Parse(buffer.AsMemory(0, checked((int)count) - 1));
            return json.RootElement.Clone();
        }
        finally { System.Buffers.ArrayPool<byte>.Shared.Return(buffer); }
    }

    internal byte[] Capture(SwapChainPanel panel)
    {
        var (width, height, _, _) = Dimensions(panel);
        var expected = checked((int)(width * height * 4));
        if (CaptureNative(handle, null, 0) != (nuint)expected) throw Error();
        var bitmap = new byte[checked(expected + 54)];
        fixed (byte* target = bitmap)
            if (CaptureNative(handle, target + 54, (nuint)expected) != (nuint)expected) throw Error();
        // A 32-bit top-down DIB in a normal BMP envelope. Only the map viewport is copied.
        bitmap[0] = (byte)'B'; bitmap[1] = (byte)'M';
        void Put(int offset, int value) => BinaryPrimitives.WriteInt32LittleEndian(bitmap.AsSpan(offset, 4), value);
        Put(2, bitmap.Length); Put(10, 54); Put(14, 40); Put(18, (int)width); Put(22, -(int)height); Put(26, 1 | (32 << 16)); Put(34, expected);
        return bitmap;
    }

    internal string Adapter()
    {
        var count = AdapterNative(handle, null, 0);
        if (count == 0) throw Error();
        var bytes = new byte[checked((int)count)];
        fixed (byte* output = bytes) _ = AdapterNative(handle, output, count);
        return Encoding.UTF8.GetString(bytes.AsSpan(0, bytes.Length - 1));
    }

    private static InvalidOperationException Error()
    {
        var count = LastError(null, 0);
        if (count <= 1) return new InvalidOperationException("The campus renderer did not finish.");
        var bytes = new byte[checked((int)count)];
        fixed (byte* output = bytes) _ = LastError(output, count);
        return new InvalidOperationException(Encoding.UTF8.GetString(bytes.AsSpan(0, bytes.Length - 1)));
    }

    private static int Check(int status) => status < 0 ? throw Error() : status;

    public void Dispose()
    {
        if (handle == 0) return;
        Check(Destroy(handle));
        handle = 0;
    }

    [LibraryImport(Library, EntryPoint = "twinview_native_abi_version")]
    private static partial uint AbiVersion();
    [LibraryImport(Library, EntryPoint = "twinview_native_create")]
    private static partial nint Create(nint panel, byte* manifest, nuint manifestLength, byte* pack, nuint packLength, uint width, uint height, float scaleX, float scaleY, View* firstView, byte* iso8601, nuint iso8601Length);
    [LibraryImport(Library, EntryPoint = "twinview_native_destroy")]
    private static partial int Destroy(nint renderer);
    [LibraryImport(Library, EntryPoint = "twinview_native_resize")]
    private static partial int ResizeNative(nint renderer, uint width, uint height, float scaleX, float scaleY);
    [LibraryImport(Library, EntryPoint = "twinview_native_present")]
    private static partial int PresentNative(nint renderer);
    [LibraryImport(Library, EntryPoint = "twinview_native_set_view")]
    private static partial int SetViewNative(nint renderer, View* view);
    [LibraryImport(Library, EntryPoint = "twinview_native_set_time")]
    private static partial int SetTimeNative(nint renderer, byte* iso8601, nuint length);
    [LibraryImport(Library, EntryPoint = "twinview_native_set_lights")]
    private static partial int SetLightsNative(nint renderer, uint* indices, nuint count);
    [LibraryImport(Library, EntryPoint = "twinview_native_pick")]
    private static partial int PickNative(nint renderer, float x, float y, out uint building);
    [LibraryImport(Library, EntryPoint = "twinview_native_stats")]
    private static partial int StatsNative(nint renderer, out FrameStats stats);
    [LibraryImport(Library, EntryPoint = "twinview_native_set_walk_world")]
    private static partial int SetWalkWorldNative(nint renderer, byte* entities, nuint entitiesLength, byte* model, nuint modelLength, byte* network, nuint networkLength);
    [LibraryImport(Library, EntryPoint = "twinview_native_map_command")]
    private static partial int CommandNative(nint renderer, byte* bytes, nuint length);
    [LibraryImport(Library, EntryPoint = "twinview_native_map_query")]
    private static partial nuint QueryNative(nint renderer, byte* bytes, nuint length, byte* output, nuint capacity);
    [LibraryImport(Library, EntryPoint = "twinview_native_capture_bgra")]
    private static partial nuint CaptureNative(nint renderer, byte* output, nuint capacity);
    [LibraryImport(Library, EntryPoint = "twinview_native_adapter")]
    private static partial nuint AdapterNative(nint renderer, byte* output, nuint capacity);
    [LibraryImport(Library, EntryPoint = "twinview_native_last_error")]
    private static partial nuint LastError(byte* output, nuint capacity);
}
