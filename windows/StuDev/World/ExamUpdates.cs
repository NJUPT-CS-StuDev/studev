using StuDev.Data;

namespace StuDev.World;

public static class ExamUpdates
{
    public static bool Fresh(ExamRecord? record, string? seen)
    {
        if (record == null || seen == null) return false;
        var changes = record.Changes.Select(c => c.Version).ToHashSet();
        int[] input = [1, record.History.FindIndex(row => row.Id == seen), .. record.History.Select(row => changes.Contains(row.Id) ? 1 : 0)];
        if (Core.Visits(input, input.Length) != 1) throw new InvalidDataException("考表更新记录不完整。");
        return input[0] != 0;
    }
}
