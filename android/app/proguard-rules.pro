# UniFFI calls exported Rust symbols through JNA reflection. Keep generated ABI names.
-keep class top.hicancan.search.** { *; }
-keep class top.hicancan.wayfind.** { *; }
-keep class top.hicancan.docstream.** { *; }
-keep class twinview.** { *; }
-keep class com.sun.jna.** { *; }
-keep interface top.hicancan.studev.timetable.personal.ScheduleLibrary { *; }
# JNA's optional desktop window helpers are unreachable on Android.
-dontwarn java.awt.Component
-dontwarn java.awt.GraphicsEnvironment
-dontwarn java.awt.HeadlessException
-dontwarn java.awt.Window
