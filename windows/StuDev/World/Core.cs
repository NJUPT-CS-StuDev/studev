using System.Runtime.InteropServices;

namespace StuDev.World;

internal static partial class Core
{
    [LibraryImport("studev_core", EntryPoint = "studev_calendar")]
    internal static partial int Calendar([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_lessons")]
    internal static partial int Lessons([In, Out] int[] words, int length);
    [LibraryImport("studev_core", EntryPoint = "studev_rooms")]
    internal static partial int Rooms([In, Out] int[] words, int length);
}
