package top.hicancan.studev.world

import com.sun.jna.Library
import com.sun.jna.Native

/** Numerical queries exchange one contiguous buffer. No app object crosses the boundary. */
internal interface CampusCore : Library {
    fun studev_room_info(words: IntArray, length: Int): Int
    fun studev_hours(words: IntArray, length: Int): Int
    fun studev_run_scope(words: IntArray, length: Int): Int
    fun studev_mornings(words: IntArray, length: Int): Int
    fun studev_visits(words: IntArray, length: Int): Int
    fun studev_reminders(words: IntArray, length: Int): Int
    fun studev_layers(words: IntArray, length: Int): Int
    fun studev_rooms(words: IntArray, length: Int): Int
    fun studev_calendar(words: IntArray, length: Int): Int
    fun studev_lessons(words: IntArray, length: Int): Int
}
internal val core by lazy { Native.load("studev_core", CampusCore::class.java) }
