package cn.studev.timetable

import cn.studev.data.Exam
import cn.studev.world.core

object ExamAttendance {
    fun scope(term: String, klass: String) = "$term:${klass.uppercase(java.util.Locale.ROOT)}"

    fun key(exam: Exam): String = with(exam) {
        val text = listOf(id, course.code.orEmpty(), course.name, campus.orEmpty(), location, date, start, end).joinToString("\u0000")
        val input = IntArray(48 + text.length)
        text.forEachIndexed { i, c -> input[48 + i] = c.code }
        require(core.studev_class_exam(input, input.size) == 1)
        String(input, 1, input[0])
    }

    fun partition(exams: List<Exam>, choices: Map<String, Boolean>): Pair<List<Exam>,List<Exam>> {
        val filter = choices.containsValue(false)
        return exams.partition { !it.skipped && (!filter || choices[key(it)] != false) }
    }
}
