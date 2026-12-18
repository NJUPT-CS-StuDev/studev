using System.Runtime.InteropServices;

namespace StuDev.World;

internal static partial class Core
{
    [LibraryImport("studev_core", EntryPoint = "studev_tones")]
    internal static partial int Tones([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_week_frame")]
    internal static partial int WeekFrame([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_week_axis")]
    internal static partial int WeekAxis([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_place_scores")]
    internal static partial int PlaceScores([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_room_info")]
    internal static partial int RoomInfo([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_hours")]
    internal static partial int Hours([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_run_scope")]
    internal static partial int RunScope([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_run_window")]
    internal static partial int RunWindow([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_mornings")]
    internal static partial int Mornings([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_class_exam")]
    internal static partial int ClassExam([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_exam_agenda")]
    internal static partial int ExamAgenda([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_slots")]
    internal static partial int Slots([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_visits")]
    internal static partial int Visits([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_history")]
    internal static partial int History([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_reminders")]
    internal static partial int Reminders([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_calendar_layers")]
    internal static partial int CalendarLayers([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_layers")]
    internal static partial int Layers([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_term_grid")]
    internal static partial int TermGrid([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_calendar")]
    internal static partial int Calendar([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_lessons")]
    internal static partial int Lessons([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_rooms")]
    internal static partial int Rooms([In, Out] int[] words, int length);
}
