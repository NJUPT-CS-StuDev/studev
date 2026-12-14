// src/campus/timetable/model/examAttendance.ts, natively.
using StuDev.Data;

namespace StuDev.World;

/// Only a student's explicit exclusions can remove exams from the selected source.
public static class ExamAttendance
{
    /// The exams one sits: all of them, but those one has explicitly said one does not take.
    public static List<Exam> Select(IEnumerable<Exam> exams, IReadOnlyDictionary<string, bool>? choices) =>
        exams.Where(e => choices?.GetValueOrDefault(e.Id, true) != false).ToList();
    /// The exams one has taken away, kept to show greyed and to restore.
    public static List<Exam> Skipped(IEnumerable<Exam> exams, IReadOnlyDictionary<string, bool>? choices) =>
        exams.Where(e => choices is not null && choices.TryGetValue(e.Id, out var attending) && !attending).ToList();
}
