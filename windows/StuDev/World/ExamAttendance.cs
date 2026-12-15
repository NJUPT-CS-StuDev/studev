using StuDev.Data;

namespace StuDev.World;

public static class ExamAttendance
{
    public static string Key(Exam exam)
    {
        var text = string.Join('\0', exam.Id, exam.Course.Code, exam.Course.Name, exam.Campus, exam.Location, exam.Date, exam.Start, exam.End);
        var input = new int[48 + text.Length];
        for (var i = 0; i < text.Length; i++) input[48 + i] = text[i];
        if (Core.ClassExam(input, input.Length) != 1) throw new InvalidDataException("考试场次不完整");
        return new string(input.Skip(1).Take(input[0]).Select(n => (char)n).ToArray());
    }

    public static (List<Exam> Attending, List<Exam> Skipped) Partition(IEnumerable<Exam> exams, IReadOnlyDictionary<string, bool> choices)
    {
        List<Exam> attending = [], skipped = [];
        var filter = choices.Values.Contains(false);
        foreach (var exam in exams)
        {
            var absent = exam.Skipped || filter && choices.GetValueOrDefault(Key(exam), true) == false;
            (absent ? skipped : attending).Add(exam);
        }
        return (attending, skipped);
    }
}
