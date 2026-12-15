package cn.studev.timetable

import cn.studev.data.*

/** Only a student’s explicit exclusions can remove exams from the selected source. */
object ExamAttendance {
    fun scope(term: String, klass: String) = "$term:${klass.uppercase(java.util.Locale.ROOT)}"
    /** The exams one sits: all of them, but those one has explicitly said one does not take. */
    fun select(exams: List<Exam>, choices: Map<String, Boolean>): List<Exam> = exams.filter { !it.skipped && choices[it.id] != false }
    /** The exams one has taken away, kept to show greyed and to restore. */
    fun skipped(exams: List<Exam>, choices: Map<String, Boolean>): List<Exam> = exams.filter { it.skipped || choices[it.id] == false }
}
