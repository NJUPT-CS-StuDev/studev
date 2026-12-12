using System.Text.Json;
using StuDev.Map;

internal static class OwnershipReplay
{
    private record Building(string Id, double X, double Y, string[] Slots);
    private record Frame(double Pitch, double Width, double Height, double CardWidth, double CardHeight, Building[] Buildings);
    private static readonly (int X, int Y)[] Offsets =
        [(0, 0), (0, -1), (0, 1), (1, 0), (-1, 0), (1, -1), (-1, -1), (1, 1), (-1, 1)];

    internal static void Run(bool oldSlots, JsonSerializerOptions opts)
    {
        var frames = JsonSerializer.Deserialize<Frame[]>(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "ownership-fixture.json")), opts)!;
        var unsafeSlots = 0;
        foreach (var frame in frames)
        {
            if (oldSlots && frame.CardWidth != 57) continue;
            var taken = new List<LabelBox>();
            var shown = new List<string>();
            var probe = "";
            var next = 0;
            var owner = new LabelOwnership((_, _) => probe[next++] switch
            {
                '0' => null,
                'x' => "other building",
                var teaching => "仙林/教" + teaching,
            });
            foreach (var b in frame.Buildings)
            {
                var chosen = -1;
                bool CheckOwner(LabelBox candidate, bool moved)
                {
                    var slot = SlotIndex(frame, b, candidate.Left, candidate.Top);
                    probe = b.Slots[slot];
                    next = 0;
                    if (!owner.Accepts(b.Id, candidate, moved)) return false;
                    chosen = slot;
                    return true;
                }
                var layout = LabelPlacement.Find(b.X, b.Y, frame.CardWidth, frame.CardHeight, frame.Width, frame.Height, taken, true,
                    oldSlots ? null : CheckOwner);
                if (layout is not { } result) continue;
                taken.Add(result.Box);
                var index = SlotIndex(frame, b, result.Left, result.Top);
                if (!oldSlots && chosen != index) throw new InvalidOperationException("Renderer slot was not checked.");
                var samples = b.Slots[index];
                var digit = b.Id[^1];
                if (samples[0] != digit || samples.Any(hit => hit != digit && (index != 0 || hit != '0')))
                {
                    Console.Error.WriteLine($"{frame.Pitch:g}°: {b.Id} slot {index}, visible owner at centre: {samples[0]}, card samples: {samples}.");
                    unsafeSlots++;
                    if (!oldSlots) Environment.Exit(1);
                }
                shown.Add(b.Id);
            }
            if (frame.Pitch == 52 && (!shown.Contains("仙林/教3") || frame.CardWidth == 57 && shown.Count != 4))
                throw new InvalidOperationException("Default angle must keep 教3 even with larger measured cards.");
            if (!oldSlots && frame.Pitch == 70 && (shown.Count == 0 || shown.Count == frame.Buildings.Length))
                throw new InvalidOperationException("At 70°, unsafe candidates must yield without deleting the whole label layer.");
            Console.WriteLine($"{frame.Pitch:g}° ({frame.CardWidth:g}×{frame.CardHeight:g} card) surface-ownership replay: {string.Join(", ", shown)}");
        }
        if (oldSlots)
        {
            if (unsafeSlots < 2) throw new InvalidOperationException("The old slots did not reproduce the two misassociated names.");
            Environment.Exit(1);
        }
        var calls = 0;
        var limited = new LabelOwnership((_, _) => { calls++; return "仙林/教3"; }, 8);
        if (limited.Accepts("仙林/教3", new LabelBox(0, 0, 57, 25), false) || calls != 8)
            throw new InvalidOperationException("Unverified slots cannot appear after the CPU pick budget.");
    }

    private static int SlotIndex(Frame frame, Building b, double left, double top)
    {
        var ix = (int)Math.Round((left - (b.X - frame.CardWidth / 2)) / (frame.CardWidth + 8));
        var iy = (int)Math.Round((top - (b.Y - frame.CardHeight / 2 - 2)) / (frame.CardHeight + 8));
        var index = Array.IndexOf(Offsets, (ix, iy));
        return index >= 0 ? index : throw new InvalidOperationException("Unexpected slot.");
    }
}
