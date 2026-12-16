package cn.studev.timetable

import dev.linen.ui.Disclosure
import dev.linen.ui.Ink
import dev.linen.ui.Linen
import dev.linen.ui.Plain
import dev.linen.ui.SmallTag
import dev.linen.ui.topHairline
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cn.studev.app.*
import cn.studev.data.ExamRecord
import cn.studev.data.ExamSource
import cn.studev.world.Exams
import cn.studev.world.Names

@Composable private fun Sources(files: List<ExamSource>) {
    val links = LocalUriHandler.current
    files.groupBy { it.notice }.forEach { (notice, adopted) ->
        val first = adopted.first()
        val attachments = adopted.filter { it.url.isNotBlank() && it.url != notice }.groupingBy { it.url }.eachCount()
        Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
            Column(Modifier.fillMaxWidth().semantics { contentDescription = "官方公告：${first.title.ifBlank { "考试安排" }}" }.clickable(role = Role.Button) { links.openUri(notice) }.heightIn(min = Linen.Size.target.dp).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Plain("${first.title.ifBlank { "官方公告" }} ↗", 13.5.sp, weight = FontWeight.Medium)
                first.published?.let { Plain("${Exams.time(it.take(10))} 官方发布", 12.sp, Ink.muted) }
            }
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(start = 8.dp, top = 6.dp)) {
                Box(Modifier.width(1.dp).fillMaxHeight().background(Ink.line))
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    adopted.forEach { source ->
                        val name = Exams.fileName(source.file)
                        if (attachments[source.url] == 1) Plain("$name ↗", 13.sp, Ink.brand, modifier = Modifier.fillMaxWidth().semantics { contentDescription = "官方附件：$name" }.clickable(role = Role.Button) { links.openUri(source.url) }.heightIn(min = Linen.Size.target.dp).padding(vertical = 8.dp))
                        else Plain(name, 13.sp, modifier = Modifier.padding(vertical = 8.dp))
                    }
                    attachments.filterValues { it > 1 }.keys.forEach { url -> Plain("官方附件 ↗", 13.sp, Ink.brand, modifier = Modifier.clickable { links.openUri(url) }.heightIn(min = Linen.Size.target.dp).padding(vertical = 8.dp)) }
                }
            }
        }
    }
}

/** The selected class's public history never disappears when a lesson is hidden. */
@Composable fun ExamRecordView(record: ExamRecord) {
    if (record.history.isEmpty()) return
    val versions = remember(record) { Exams.history(record) }
    val groups = remember(versions) { Exams.historyGroups(versions) }
    var chosen by remember(record) { mutableStateOf<String?>(null) }
    val mark = marks()
    Column(Modifier.padding(top = 24.dp, bottom = 24.dp)) {
        record.checked?.let { Plain("公开考表核对时间 · ${Exams.time(it)}", 13.sp, Ink.muted, modifier = Modifier.padding(bottom = 6.dp)) }
        val affected = versions.count { it.changes.isNotEmpty() }
        Row(Modifier.padding(top = 20.dp, bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Plain("班级考表更新记录", 17.sp, weight = FontWeight.SemiBold)
            Plain("${versions.size} 版" + if (affected > 0) " · $affected 次影响本班" else "", 12.sp, Ink.muted)
        }
        groups.forEach { group -> key(group.first().id) {
            var expanded by remember { mutableStateOf(false) }
            if (group.size > 1) {
                val range = listOf(group.last(), group.first()).map { Exams.time(it.published) }.distinct().joinToString(" – ")
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Box(Modifier.width(16.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
                        Box(Modifier.width(1.dp).fillMaxHeight().background(Ink.line))
                        Box(Modifier.size(8.dp, 16.dp).background(Ink.paper, CircleShape).border(1.dp, Ink.muted, CircleShape))
                    }
                    Disclosure(expanded, Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 6.dp), onChange = {
                        expanded = it
                        if (!it && group.any { v -> v.id == chosen }) chosen = null
                    }) {
                        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Plain(range, 13.sp, Ink.muted)
                            Plain("${group.size} 版未记录本班变动", 12.sp, Ink.muted)
                        }
                    }
                }
            }
            if (group.size == 1 || expanded) group.forEach { version -> key(version.id) {
                val current = version === versions.first()
                val counts = Exams.changeNames.keys.mapNotNull { kind ->
                    version.changes.count { it.change == kind }.takeIf { it > 0 }?.let { kind to it }
                }
                val accent = when (counts.singleOrNull()?.first) {
                    "added" -> mark.free
                    "removed" -> MaterialTheme.colorScheme.error
                    else -> if (counts.isNotEmpty()) mark.warning else if (current) Ink.brand else null
                }
                val open = chosen == version.id
                val shape = RoundedCornerShape(Linen.Radius.card.dp)
                val colors = MaterialTheme.colorScheme
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Box(Modifier.width(16.dp).fillMaxHeight()) {
                        Box(Modifier.align(Alignment.TopCenter).padding(top = if (current) 28.dp else 0.dp).width(1.dp)
                            .then(if (version === versions.last()) Modifier.height(if (current) 0.dp else 30.dp) else Modifier.fillMaxHeight()).background(Ink.line))
                        Box(Modifier.align(Alignment.TopCenter).padding(top = 20.dp).size(20.dp).then(if (current) Modifier.background(colors.primaryContainer, CircleShape) else Modifier), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(12.dp).background(accent ?: Ink.paper, CircleShape).border(2.dp, accent ?: Ink.muted, CircleShape))
                        }
                    }
                    Column(Modifier.weight(1f).padding(bottom = 14.dp).clip(shape).background(if (current && open) lerp(colors.surfaceContainerHigh, Ink.brand, .07f) else if (open) colors.surfaceContainerHigh else colors.surfaceContainer).border(1.dp, if (current) Ink.brand.copy(alpha = .4f) else Ink.line, shape)) {
                        Disclosure(open, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), onChange = { chosen = if (it) version.id else null }) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Plain(Exams.versionTime(version), 15.sp, weight = FontWeight.SemiBold)
                                if (current) SmallTag("当前版本", colors.primaryContainer, colors.onPrimaryContainer)
                                val impact = if (counts.isEmpty()) Exams.impact(version.baseline, version.changes)
                                    else counts.joinToString(" · ") { (kind, n) -> "${Exams.changeNames.getValue(kind)} $n 门" }
                                Plain(impact, 12.5.sp, accent?.takeIf { counts.isNotEmpty() } ?: Ink.muted)
                                Exams.versionSeen(version)?.let { Plain(it, 12.sp, Ink.muted) }
                            }
                        }
                        if (open) Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp)) {
                            if (version.changes.isNotEmpty()) Column(Modifier.fillMaxWidth().topHairline(Ink.line).padding(top = 12.dp, bottom = 16.dp)) {
                                Plain("对本班的影响", 13.sp, weight = FontWeight.SemiBold)
                                version.changes.forEach { change ->
                                    Row(Modifier.padding(vertical = 7.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Plain(Exams.changeNames.getValue(change.change), 11.5.sp, when (change.change) { "added" -> mark.free; "changed" -> mark.warning; else -> colors.error }, FontWeight.Medium)
                                        Column(Modifier.weight(1f)) {
                                            Plain(Names.course(change.course.name), 14.sp)
                                            Exams.changeLines(change).forEach { Plain(it, 12.5.sp, Ink.muted) }
                                        }
                                    }
                                }
                            }
                            Column(Modifier.fillMaxWidth().topHairline(Ink.line).padding(top = 12.dp)) {
                                Plain("学校发布的文件 · ${version.files.size} 份", 13.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(bottom = 8.dp))
                                Sources(version.files)
                            }
                        }
                    }
                }
            } }
        } }
    }
}
