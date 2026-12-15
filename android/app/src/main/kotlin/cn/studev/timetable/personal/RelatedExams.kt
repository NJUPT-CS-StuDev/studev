package cn.studev.timetable.personal

import androidx.compose.runtime.*
import androidx.compose.ui.unit.sp
import cn.studev.app.AcademicState
import cn.studev.data.*
import cn.studev.design.ScheduleCopy
import cn.studev.world.CampusLine
import cn.studev.world.LineEvent
import dev.linen.ui.*
import java.time.LocalDate

private fun basis(method: String) = when (method) {
    "name" -> ScheduleCopy.relatedName
    "campus" -> ScheduleCopy.relatedCampus
    else -> ScheduleCopy.relatedCode
}

@Composable internal fun CourseExams(meeting: TeachingMeeting, line: CampusLine, onOpen: (LineEvent) -> Unit) {
    if (line.exams.isEmpty()) return
    var links by remember(meeting, line.exams) { mutableStateOf(emptyList<ExamLink>()) }
    LaunchedEffect(meeting, line.exams) {
        links = related(listOf(meeting), line.exams).links
    }
    val matches = links.associateBy { it.exam }
    line.exams.filter { it.id in matches }.sortedBy { it.date + it.start }.forEach { exam ->
        val method = matches.getValue(exam.id).basis
        val event = line.on(LocalDate.parse(exam.date)).firstOrNull { it.exam?.id == exam.id } ?: return@forEach
        KeyRow(if (method == "code") "考试" else "相关考试", exam.date + " " + exam.start + "–" + exam.end,
            listOfNotNull(exam.location.takeIf { it.isNotBlank() }, basis(method).takeIf { method != "code" }).joinToString(" · "),
            chevron = true, onClick = { onOpen(event) })
    }
}

@Composable internal fun RelatedExams(state: AcademicState, confirm: (Seat) -> Unit) {
    val selected = state.selected
    val repo = state.repository ?: return
    if (repo.examTerm == null || selected.uncut.isEmpty()) return
    var groups by remember(repo, selected) { mutableStateOf(emptyList<Suggestion>()) }
    LaunchedEffect(repo, selected) {
        val catalog = ScheduleReads().read(ScheduleSource.ExamLinks) { repo.allExams() } ?: return@LaunchedEffect
        groups = related(selected.uncut, selected.candidates, catalog).suggestions
    }
    if (groups.isEmpty()) return
    var expanded by remember(selected) { mutableStateOf(false) }
    var active by remember(selected) { mutableStateOf<Suggestion?>(null) }
    TextAction(if (expanded) "收起相关考试" else ScheduleCopy.relatedTitle + " · " + groups.size + " 门", { expanded = !expanded })
    if (!expanded) return
    Plain(ScheduleCopy.relatedInfo, 14.sp, Ink.muted)
    groups.forEach { group ->
        val n = group.options.size
        val detail = if (group.sessions > 1) group.sessions.toString() + " 个时间" else "$n 个考场"
        KeyRow(null, group.name, listOf(basis(group.basis), group.code, group.campus, detail).filter(String::isNotBlank).joinToString(" · "),
            chevron = true, onClick = { active = if (active == group) null else group })
        if (group == active) {
            Plain(when {
                group.sessions > 1 -> ScheduleCopy.relatedMultiple
                n > 1 -> ScheduleCopy.relatedRooms
                else -> ScheduleCopy.relatedOne
            }, 14.sp, Ink.muted)
            group.options.forEach { row ->
                KeyRow(null, row.date + " " + row.start + "–" + row.end, row.campus + " " + row.location,
                    trailing = { TextAction(ScheduleCopy.relatedAdd, { confirm(row) }) })
            }
        }
    }
}
