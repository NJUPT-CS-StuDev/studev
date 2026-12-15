package cn.studev.timetable.personal

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.data.Exam
import cn.studev.data.ExamPlaceTime
import cn.studev.data.ExamReview
import cn.studev.design.ScheduleCopy
import cn.studev.world.Exams
import dev.linen.ui.*
import java.time.LocalDate

private fun time(day: String, start: String, end: String) =
    LocalDate.parse(day).let { it.monthValue.toString() + "月" + it.dayOfMonth + "日 " + start + "–" + end }
private fun ExamPlaceTime.describe() = time(date, start, end) + " · " + Exams.writtenPlace(campus, location)

@Composable private fun Choices(check: ExamReview, choose: (ExamPlaceTime) -> Unit) {
    if (check.count == 0 || (check.sameRoom != null && check.count == 1)) return
    var expanded by remember(check) { mutableStateOf(false) }
    TextAction(if (expanded) "收起公开安排" else ScheduleCopy.reviewOptions + " · " +
        check.sessions.size + " 个时段，" + check.count + " 个考场", { expanded = !expanded })
    if (!expanded) return
    Plain(ScheduleCopy.reviewPick, 13.sp, Ink.muted)
    check.sessions.forEach { session ->
        Plain(time(session.date, session.start, session.end), 14.sp, weight = FontWeight.SemiBold)
        session.sites.forEach { site ->
            var open by remember(site) { mutableStateOf(session.sites.size == 1 && site.rooms.size <= 8) }
            TextAction(site.campus + " · " + site.rooms.size + " 个考场" + if (open) "  收起" else "", { open = !open })
            if (open) FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                site.rooms.forEach { room ->
                    TextAction(room, { choose(ExamPlaceTime(session.date, session.start, session.end, site.campus, room)) })
                }
            }
        }
    }
}

@Composable internal fun ExamReviews(term: String, plan: Plan, rows: Projection, change: (suspend () -> Plan) -> Unit) {
    if (rows.unavailable) Plain(ScheduleCopy.unavailable, 14.sp, Ink.muted)
    val seats = plan.exams?.seats ?: return
    val uri = LocalUriHandler.current
    var decision by remember(plan, rows) { mutableStateOf<Decision?>(null) }
    fun choose(exam: Exam, slot: ExamPlaceTime, undo: Boolean = false) {
        decision = Decision(if (undo) ScheduleCopy.reviewUndoAsk else ScheduleCopy.reviewApply,
            exam.course.name + "\n" + slot.describe()) { change { review(term, plan, exam, if (undo) null else slot) } }
    }
    Confirm(decision) { decision = null }
    rows.exams.forEachIndexed { i, exam ->
        val check = exam.review ?: return@forEachIndexed
        val current = seats[i].current
        val reason = when (check.reason) {
            "rescheduled" -> ScheduleCopy.rescheduled
            "different" -> ScheduleCopy.different
            "unlisted" -> ScheduleCopy.unlisted
            "ambiguous" -> ScheduleCopy.ambiguous
            else -> error("无法识别核对内容")
        }
        key(exam.id) {
            Column(Modifier.fillMaxWidth().background(Ink.sunken, RoundedCornerShape(14.dp)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Plain(exam.course.name, 16.sp, weight = FontWeight.SemiBold)
                Plain(reason, 14.sp, Ink.muted)
                Plain(ScheduleCopy.reviewCurrent, 13.sp, Ink.muted)
                Plain(current.describe(), 14.sp)
                check.sameRoom?.let {
                    Plain(ScheduleCopy.reviewProposed, 13.sp, Ink.muted)
                    Plain(it.describe(), 14.sp, Ink.brand, weight = FontWeight.SemiBold)
                }
                Plain(if (check.sessions.size > 1) ScheduleCopy.reviewMany else ScheduleCopy.reviewVerify, 14.sp, Ink.muted)
                TextAction(ScheduleCopy.registrar + " ↗", { uri.openUri(ScheduleCopy.registrarUrl) })
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    check.sameRoom?.let { slot -> ActionButton(ScheduleCopy.reviewChoose, go = true) { choose(exam, slot) } }
                    ActionButton(ScheduleCopy.reviewKeep) { choose(exam, current) }
                }
                Choices(check) { choose(exam, it) }
            }
        }
    }
    val checked = seats.indices.filter { seats[it].confirmation != null && it < rows.exams.size }
    if (checked.isEmpty()) return
    var open by remember(plan) { mutableStateOf(false) }
    TextAction((if (open) "收起" else "") + ScheduleCopy.reviewSaved + " · " + checked.size + " 场", { open = !open })
    if (open) checked.forEach { i ->
        val seat = seats[i]
        val exam = rows.exams[i]
        val choice = requireNotNull(seat.confirmation)
        Plain(seat.name, 15.sp, weight = FontWeight.SemiBold)
        Plain(choice.slot.describe(), 14.sp)
        Plain(importedAt(choice.at) + " 核对" + if (exam.review != null) " · 安排有变" else "", 13.sp, Ink.muted)
        TextAction(ScheduleCopy.reviewUndo, { choose(exam, seat.original, true) })
    }
}
