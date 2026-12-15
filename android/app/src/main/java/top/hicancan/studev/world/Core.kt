package top.hicancan.studev.world

import com.sun.jna.Library
import com.sun.jna.Native

/** Numerical queries exchange one contiguous buffer. No app object crosses the boundary. */
internal interface CampusCore : Library {
    fun studev_rooms(words: IntArray, length: Int): Int
    fun studev_calendar(words: IntArray, length: Int): Int
    fun studev_lessons(words: IntArray, length: Int): Int
}
internal val core by lazy { Native.load("studev_core", CampusCore::class.java) }
