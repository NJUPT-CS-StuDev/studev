package top.hicancan.studev.world

import top.hicancan.studev.data.TeachingMeeting
import top.hicancan.studev.world.Courses.identity
import top.hicancan.studev.world.Courses.linked

object CourseTones {
    fun of(meetings: List<TeachingMeeting>): Map<String, Int> = allot(meetings.map { identity(it) to it.weekday })
    /** One timeline's colours: a lab takes its course's tone, and a course that only has labs gets one too. */
    fun of(line: CampusLine): Map<String, Int> = allot(line.meetings.map { identity(it) to it.weekday } + line.labs.map { linked(it, line.courseMeetings) to it.weekday })
    /** The tone of something on a timeline: a lesson's own, a lab its course's. */
    fun toneOf(event: LineEvent, tones: Map<String, Int>, meetings: List<TeachingMeeting>) =
        event.meeting?.let { tones[identity(it)] } ?: event.lab?.let { tones[linked(it, meetings)] }

    private fun allot(courses: List<Pair<String, Int>>): Map<String, Int> {
        if (courses.isEmpty()) return emptyMap()
        val days = sortedMapOf<String, Int>()
        for ((key, day) in courses) days[key] = days.getOrDefault(key, 0) or (1 shl (day - 1))
        val ids = days.keys.toList()
        val words = IntArray(ids.size * 2)
        days.values.forEachIndexed { i, mask -> words[2 * i] = mask }
        check(core.studev_tones(words, words.size) == 1)
        return ids.indices.associate { i -> ids[words[2 * i]] to words[2 * i + 1] }
    }
}
