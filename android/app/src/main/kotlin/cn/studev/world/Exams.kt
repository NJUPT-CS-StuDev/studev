package cn.studev.world

import cn.studev.data.*
import cn.studev.design.ScheduleCopy
import java.time.LocalDate

/** Exam dates, official history and per-class changes. */
object Exams {
    data class Agenda(val upcoming: List<Exam>, val ended: List<Exam>) {
        fun days(today: LocalDate) = upcoming.groupBy { it.date }.map { (date, list) ->
            val day = LocalDate.parse(date)
            Triple(day, CampusLine.daysBetween(today, day), list)
        }
    }

    fun agenda(exams: List<Exam>, now: Moment): Agenda {
        val input = IntArray(2 + 3 * exams.size)
        input[0] = now.min
        exams.forEachIndexed { i, exam ->
            input[2 + 3 * i] = CampusLine.daysBetween(now.date, LocalDate.parse(exam.date))
            input[3 + 3 * i] = clock(exam.start)
            input[4 + 3 * i] = clock(exam.end)
        }
        require(core.studev_exam_agenda(input, input.size) == 1)
        val order = List(exams.size) { exams[input[it + 2]] }
        return Agenda(order.take(input[0]), order.drop(input[0]))
    }

    fun place(exam: Exam) = (exam.room?.let(Names::room) ?: exam.location).ifBlank { ScheduleCopy.examPlacePending }
    fun writtenPlace(campus: String?, location: String) =
        listOfNotNull(campus?.takeIf { it.isNotBlank() }, location.ifBlank { ScheduleCopy.examPlacePending }).joinToString(" ")
    data class Version(val id: String, val observed: String?, val published: String, val baseline: Boolean, val files: List<ExamSource>, val changes: List<ExamChange>)
    fun history(record: ExamRecord) = record.history.map { Version(it.id, it.observed, it.published, it.baseline, it.files, record.changes.filter { change -> change.version == it.id }) }.reversed()
    fun historyGroups(versions: List<Version>): List<List<Version>> {
        if (versions.isEmpty()) return emptyList()
        val spans = IntArray(versions.size) { if (versions[it].baseline || versions[it].changes.isNotEmpty()) 1 else 0 }
        require(core.studev_history(spans, spans.size) == 1)
        return versions.indices.filter { spans[it] > 0 }.map { versions.subList(it, it + spans[it]) }
    }
    fun impact(baseline: Boolean, changes: List<ExamChange>) = if (baseline) "首次记录" else if (changes.isEmpty()) ScheduleCopy.classUnchanged else "本班 ${changes.size} 门考试有变动"
    fun time(value: String): String {
        if (value.length == 10) return LocalDate.parse(value).let { "${it.monthValue}月${it.dayOfMonth}日" }
        val local = java.time.OffsetDateTime.parse(value).atZoneSameInstant(CampusDay.zone)
        return "${local.monthValue}月${local.dayOfMonth}日 ${hm(local.hour * 60 + local.minute)}"
    }
    /** Every version is named the same way, by the office's publication; when it was first seen is a second line. */
    fun versionTime(version: ExamVersion) = "${time(version.published)} 官方发布"
    fun versionTime(version: Version) = "${time(version.published)} 官方发布"
    fun versionSeen(version: Version) = version.observed?.let { "${time(it)} 收录" }
    fun fileName(file: String) = file.replace(Regex("^\\d{4}-\\d{2}-\\d{2}-"), "")
    /** When an exam reminds; same keys and minutes as web/campus/timetable/model/calendar.ts. */
    val REMINDERS = cn.studev.design.ExamRemindersCopy.labels.toList()
    val DEFAULT_REMINDERS = listOf("eve", "hour")
    /** Minutes before an exam starting at `start` (minutes into its day). */
    fun reminderMinutes(key: String, start: Int): Int {
        val offsets = intArrayOf(start, 0, 0, 0, 0)
        require(core.studev_reminders(offsets, offsets.size) == 1)
        return offsets[REMINDERS.indexOfFirst { it.first == key }]
    }
    fun fresh(record: ExamRecord?, seen: String?): Boolean {
        if (record == null || seen == null) return false
        val changes = record.changes.mapTo(mutableSetOf()) { it.version }
        val input = IntArray(2 + record.history.size)
        input[0] = 1
        input[1] = record.history.indexOfFirst { it.id == seen }
        record.history.forEachIndexed { index, version -> input[2 + index] = if (version.id in changes) 1 else 0 }
        require(core.studev_visits(input, input.size) == 1)
        return input[0] != 0
    }
    private fun key(code: String?, name: String) = code ?: name
    /** The changes that led to this sitting, oldest first. */
    fun changesOf(record: ExamRecord?, exam: Exam) = record?.changes.orEmpty().filter { change ->
        change.change != "removed" && key(change.course.code, change.course.name) == key(exam.course.code, exam.course.name) &&
            change.after.orEmpty().any { it.date == exam.date && it.start == exam.start }
    }
    /** A sitting whose time or place the office changed after first publishing it. */
    fun wasChanged(record: ExamRecord?, exam: Exam) = changesOf(record, exam).any { it.change == "changed" }
    /** The day a sheet was published: its file name starts with it. */
    fun publishedOn(file: String) = file.take(10)
    /** A sheet's name as people would say it: no date, no school year, no file type. */
    fun sheetName(file: String) = file.replace(Regex("\\.[a-zA-Z]+$"), "").replace(Regex("^\\d{4}-\\d{2}-\\d{2}-"), "").replace(Regex("\\d{4}-\\d{4}学年第[一二]学期"), "").removeSuffix("-学生用表")
    /** The course behind an exam, as the timetable knows it. */
    fun courseOf(meetings: List<TeachingMeeting>, course: ExamCourse) = meetings.firstOrNull { key(it.course.code, it.course.name) == key(course.code, course.name) }?.course
    /** "1–16 周", "1–17 周（单）", "2、5、9 周". */
    fun weeksText(weeks: List<Int>): String {
        val sorted = weeks.sorted()
        if (sorted.isEmpty()) return ""
        val first = sorted.first(); val last = sorted.last()
        return when {
            sorted.size == 1 -> "第 $first 周"
            last - first + 1 == sorted.size -> "$first–$last 周"
            sorted.zipWithNext().all { (a, b) -> b - a == 2 } -> "$first–$last 周（${if (first % 2 == 1) "单" else "双"}）"
            else -> "${sorted.joinToString("、")} 周"
        }
    }
    /** How many times a lesson still meets from now: the weeks it is on, less public holidays. */
    fun lessonsLeft(term: TeachingTerm, meeting: TeachingMeeting, holidays: Map<LocalDate, String>, now: Moment, end: Int) = meeting.weeks.count { week ->
        val start = term.weeks.firstOrNull { it.week == week }?.start ?: return@count false
        val date = LocalDate.parse(start).plusDays(meeting.weekday - 1L)
        date !in holidays && (date > now.date || (date == now.date && end > now.min))
    }
    private val fields: List<Pair<String, (ExamSlot) -> String?>> = listOf(
        "时间" to { "${it.date} ${it.start}–${it.end}" }, "地点" to { it.location }, "校区" to { it.campus }, "老师" to { it.teacher }, "人数" to { it.students?.toString() }, "备注" to { it.note },
    )
    private fun slotText(slots: List<ExamSlot>?, read: (ExamSlot) -> String?) = slots.orEmpty().map { read(it)?.takeIf(String::isNotEmpty) ?: "未填写" }.distinct().joinToString("、").ifEmpty { "未填写" }
    /** What one change did, in words. */
    fun changeLines(change: ExamChange): List<String> = when (change.change) {
        "changed" -> fields.mapNotNull { (label, read) -> val before = slotText(change.before, read); val after = slotText(change.after, read); if (before == after) null else "$label：$before → $after" }
        "added" -> listOf("${slotText(change.after, fields[0].second)} · ${slotText(change.after, fields[1].second)}")
        else -> listOf("原定 ${slotText(change.before, fields[0].second)}")
    }
    val changeNames = mapOf("added" to "新增", "changed" to "调整", "removed" to "已移除")
}
