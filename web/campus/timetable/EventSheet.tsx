import { Input, requestConfirmation, Tabs } from '@hicancan/linen-ui';
import { guide, help } from '@/world/config';
import { CourseExams } from './personal/RelatedExams';
import { useEffect, useRef, useState } from 'react';
import { schedule as copy } from '../../../design/strings.json';
import { loadMaterials } from '@/world/data';
import { loadKnowledge, type KnowledgeCourse } from '@/world/knowledge';
import { kindCounts, MATERIAL_KINDS, materialsOf, type CourseMaterials, type Material } from '@/world/materials';
import { arrange } from '@/world/layers';
import { eventsOn, meetingAround, runTally, sharingSlot, type CampusEvent, type EventKind, type Timeline } from '@/world/events';
import { courseIdentity } from '@/world/courses';
import { courseToneStyle, eventTone, timelineTones } from '@/timetable/model/courseColors';
import type { ExamRecord } from '@/world/data';
import { changeLines, changesOf, courseOf, examPlace, examFileName, examTime, examVersionTime, lessonsLeft, publishedOn, sheetName, weeksText } from '@/world/exams';
import { courseName, isRoom, roomLabel, unplaced } from '@/world/names';
import { dateLabel, hm, momentText, WEEKDAYS, weekdayOf, type Moment } from '@/world/time';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { TextAction } from '@/ui/Controls';
import { TaskSheet } from './TaskSheet';
import { EventChoices } from './EventChoices';
import { labCourseKey } from '@/world/labs';

const KIND = { class: '课', lab: '实验', exam: '考试', run: '早锻炼', task: '待办' } as const;
const whoLink = (type: string, id: string) => `/?who=${type}:${encodeURIComponent(id)}&scale=week`;
const courseLine = (course: { credits: number | null; nature: string | null; assessment?: string | null } | null) =>
    course ? [course.credits !== null ? `${course.credits} 学分` : null, course.nature, course.assessment ? `考核：${course.assessment}` : null].filter(Boolean).join(' · ') : '';

/** Classes sitting or taught together, folded: "4 个班 · 102 人", open to see which. */
function Together({ label, classes, people }: { label: string; classes: string[]; people: number | null }) {
    if (classes.length < 2 && people === null) return null;
    return (
        <details className="kv together">
            <summary><span className="k">{label}</span><span className="v">{classes.length > 1 ? `${classes.length} 个班` : classes[0]}{people !== null ? ` · ${people} 人` : ''}</span></summary>
            {classes.length > 1 && <p className="meta">{classes.join('、')}</p>}
        </details>
    );
}

/** Who teaches it, in one row as the classes are: each name opens that teacher's timetable. */
export function Teachers({ names }: { names: string[] }) {
    const each = [...new Set(names.flatMap(name => name.split('、')).map(name => name.trim()).filter(Boolean))];
    if (each.length === 0) return null;
    return (
        <div className="kv">
            <span className="k">老师</span>
            <span className="v people">{each.map(name => <a key={name} href={whoLink('teacher', name)} aria-label={`${name} 的课表`}>{name}</a>)}</span>
        </div>
    );
}

/** A material's name as shown: its file's name, with the folder it is in when the file's name alone says little. */
const shownTitle = (title: string) => {
    const parts = title.replace(/\.[a-z0-9]+$/i, '').split(' · ');
    const name = parts.at(-1)!;
    return name.length > 4 || parts.length < 2 ? name : `${parts.at(-2)} ${name}`;
};

/** One kind of material: the newest few, the rest a tap away. */
function Kind({ kind, items }: { kind: string; items: Material[] }) {
    const [all, setAll] = useState(false);
    const shown = all ? items : items.slice(0, 4);
    return <section><h4>{kind}</h4>
        {shown.map(item => <a key={item.url} href={item.url} target="_blank" rel="noreferrer"><span>{shownTitle(item.title)}</span><small>{[item.term, item.ext?.toUpperCase()].filter(Boolean).join(' · ')}</small></a>)}
        {items.length > shown.length && <button className="more" onClick={() => setAll(true)}>还有 {items.length - shown.length} 份</button>}
    </section>;
}

/** What students have shared for the course, folded: "资料 · 试卷 4 · 复习 2", open to see each by kind. */
function Materials({ course }: { course: string }) {
    const [all, setAll] = useState<CourseMaterials[] | null>(null);
    useEffect(() => { let live = true; void loadMaterials().then(list => { if (live) setAll(list); }, () => {}); return () => { live = false; }; }, []);
    const found = all && materialsOf(all, course);
    if (!found) return null;
    return (
        <details className="kv together materials">
            <summary><span className="k">资料</span><span className="v">{kindCounts(found.items).map(([kind, count]) => `${kind} ${count}`).join(' · ')}</span></summary>
            <div className="mat">
                {MATERIAL_KINDS.map(kind => { const items = found.items.filter(item => item.kind === kind); return items.length > 0 && <Kind key={kind} kind={kind} items={items} />; })}
                <p className="meta">同学们整理的南邮历年资料{found.note && <> · <a href={found.note.url} target="_blank" rel="noreferrer">说明</a></>}</p>
            </div>
        </details>
    );
}

function KnowledgeLink({ code, course }: { code?: string | null; course: string }) {
    const [found, setFound] = useState<KnowledgeCourse | null>(null);
    useEffect(() => {
        let live = true;
        void loadKnowledge().then(index => {
            if (!live) return;
            const norm = code?.trim().toUpperCase();
            setFound(index.courses.find(c => (norm && c.codes.includes(norm)) || c.name === course || c.former.includes(course)) ?? null);
        }, () => {});
        return () => { live = false; };
    }, [code, course]);
    if (!found) return null;
    const topics = found.chapters.reduce((n, ch) => n + ch.topics.length, 0);
    return <a className="kv" href={`/knowledge/?course=${encodeURIComponent(found.id)}`}><span className="k">知识</span><span className="v">查看这门课的知识与真题<small>{found.chapters.length} 章 · {topics} 个知识点</small></span><Chevron /></a>;
}

export function CourseResources({ code, course }: { code?: string | null; course: string }) {
    return <><KnowledgeLink code={code} course={course} /><Materials course={course} /></>;
}

/**
 * One thing on the timetable, wherever it was tapped: a lesson, a lab, an exam or 早锻炼. It says what
 * matters for going there and preparing, and links on to the course, the people and the rest.
 */
export function EventSheet({ event, line, now, isMe, record, campus, order, onClose, onOpen, onHide, onLast, onSkipExam, onSkipLab, onDropLab, onRename, onUnplan, onPlan, onExams }: {
    event: CampusEvent; line: Timeline; now: Moment; isMe: boolean; record: ExamRecord | null; campus: string | null; order: readonly EventKind[];
    onClose: () => void; onOpen: (event: CampusEvent) => void; onHide: (event: CampusEvent) => void; onSkipExam: (event: CampusEvent) => void;
    onSkipLab: (event: CampusEvent) => void; onDropLab: (event: CampusEvent) => void; onRename: (event: CampusEvent, name: string | null) => void;
    onLast?: { active: boolean; choose: () => void };
    onUnplan: () => void; onPlan: () => void; onExams: () => void;
}) {
    // The sheet is the tile it opened from, enlarged: the same colour. Things on at the same time sit in a strip
    // above it, in the order they are stacked, and switch in place, by a tap or a sideways swipe.
    const tones = timelineTones(line);
    const toneOf = (item: CampusEvent) => { const tone = eventTone(tones, item, line.courseMeetings ?? line.meetings); return tone !== undefined ? courseToneStyle(tone) : undefined; };
    const layout = arrange(eventsOn(line, event.date), order, event);
    const together = layout.peers;
    const dayExams = together.filter(item => item.kind === 'exam');
    const at = together.findIndex(item => item.id === event.id);
    const swipe = useRef<number | null>(null);
    const swiped = useRef(false);
    const peers = useRef<HTMLDivElement>(null);
    useEffect(() => {
        peers.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [event.id]);
    const [naming, setNaming] = useState<string | null>(null);
    const strip = together.length > 1 && (
        <div className="sw" ref={peers}
            onPointerDown={pointer => { swipe.current = pointer.clientX; swiped.current = false; }}
            onPointerCancel={() => { swipe.current = null; }}
            onPointerUp={pointer => {
                const from = swipe.current;
                swipe.current = null;
                if (from === null || Math.abs(pointer.clientX - from) < 48) return;
                swiped.current = true;
                const next = together[at + (pointer.clientX < from ? 1 : -1)];
                if (next) onOpen(next);
            }}
            onClickCapture={click => { if (swiped.current && click.detail) click.stopPropagation(); }}>
            <Tabs label={dayExams.length > 1 ? '当天的考试' : '同时段'} selected={event.id}
                items={together.map(item => ({
                    key: item.id, name: `${item.name}，${KIND[item.kind]}，${hm(item.start)}`,
                    label: <span className={`sw-i ${item.kind}`} style={toneOf(item)}>
                        <b>{item.short}</b><span>{KIND[item.kind]} · {hm(item.start)}</span>
                    </span>,
                }))}
                onSelect={id => onOpen(together.find(item => item.id === id)!)} />
        </div>
    );
    const choices = isMe ? <EventChoices key={event.id} event={event} line={line} overlaps={layout.overlaps} /> : null;
    const dress = { top: strip || undefined, className: `toned ${event.kind}`, style: toneOf(event) };
    if (event.task) { const task = line.tasks.find(item => item.id === event.task!.id) ?? event.task; return <TaskSheet key={task.id} task={task} line={line} top={strip || undefined} onClose={onClose} />; }
    const when = `${WEEKDAYS[weekdayOf(event.date)]} ${dateLabel(event.date)} · ${hm(event.start)}–${hm(event.end)}`;
    const run = line.run;
    if (event.kind === 'run' && run) {
        const place = run.rule.xianlin;
        return (
            <Sheet title="早锻炼" {...dress} onClose={onClose}>
                <div className="meta">{when}</div>
                {place && <div className="btns"><a className="btn go" href={`/map/?nav=${encodeURIComponent(`仙林/${place.route[0]}`)}`}>去起点</a></div>}
                {place && <div className="kv"><span className="k">路线</span><span className="v">{place.route.join(' ↔ ')}，约 {place.metres} 米</span></div>}
                {place && <div className="kv"><span className="k">刷脸</span><span className="v">起点 {place.start_scan_end} 前，终点 {place.end_scan_end} 前<small>{place.male_minutes === place.female_minutes ? `${place.male_minutes} 分钟内跑完` : `男生 ${place.male_minutes} 分钟、女生 ${place.female_minutes} 分钟内跑完`}</small></span></div>}
                <button className="kv" onClick={onPlan}><span className="k">次数</span><span className="v">{runTally(run, now).count} / {run.rule.required}<small>编排整个学期</small></span><Chevron /></button>
                {choices}
                <button className="kv" onClick={onUnplan}><span className="k" /><span className="v danger">这天没跑</span></button>
            </Sheet>
        );
    }
    const placed = !unplaced(event.room);
    const name = event.room ? roomLabel(event.room) : null;
    const go = placed ? <div className="btns">
        <a className="btn" href={`/map/?place=${encodeURIComponent(event.room!)}&t=${momentText({ date: event.date, min: event.start })}`}>在地图上看</a>
        <a className="btn go" href={`/map/?nav=${encodeURIComponent(event.room!)}`}>去这里</a>
    </div> : <div style={{ height: 12 }} />;
    const teachers = <Teachers names={event.teachers} />;
    const courseTitle = courseName(event.meeting?.course.name ?? event.lab?.course.name ?? event.exam?.course.name ?? event.name);
    const courseCode = event.meeting?.course.code ?? event.lab?.course.code ?? event.exam?.course.code;
    const course = <><a className="kv" href={whoLink('course', courseTitle)}><span className="k">课程</span><span className="v">这门课的全部时段</span><Chevron /></a><CourseResources code={courseCode} course={courseTitle} /></>;

    const dayOff = line.holidays.get(event.date);

    if (event.kind === 'lab' && event.lab) {
        const lab = event.lab;
        const facts = courseOf(line.courseMeetings ?? line.meetings, lab);
        return (
            <Sheet title={<><span className="tag lab">实验</span>{event.name}</>} {...dress} onClose={onClose}>
                {facts && <div className="meta">{courseLine({ credits: facts.credits, nature: facts.nature })}</div>}
                <div className="meta strong">{when} · {name ?? lab.place}</div>
                {dayOff && help.labHoliday && <div className="meta">这天是{dayOff}。{help.labHoliday}</div>}
                {go}
                <div className="kv"><span className="k">项目</span><span className="v">{lab.project}{lab.group !== null && <small>第 {lab.group} 组</small>}</span></div>
                {/排|[（(]/.test(lab.location) && <div className="kv"><span className="k">座位</span><span className="v">{lab.location.replaceAll(',', '、')}</span></div>}
                <Together label="一起上" classes={lab.classes} people={lab.students} />
                {teachers}
                {isRoom(event.room) && <a className="kv" href={whoLink('room', event.room!)}><span className="k">教室</span><span className="v">{name} 的课表</span><Chevron /></a>}
                {course}
                <div className="kv"><span className="k">来源</span><span className="v">{sheetName(lab.source)}{!lab.id.startsWith('personal/lab/') && <small>{dateLabel(publishedOn(lab.source))} 的版本{help.labSource && '。' + help.labSource}</small>}</span></div>
                {choices}
                {isMe && <button className="kv" onClick={() => onSkipLab(event)}><span className="k" /><span className="v danger">不上这次实验</span></button>}
                {isMe && <button className="kv" onClick={() => onDropLab(event)}><span className="k" /><span className="v danger">不上这门实验<small>共 {line.labs.filter(other => labCourseKey(other) === labCourseKey(lab)).length} 次，可在「日程管理」的「实验安排」中恢复</small></span></button>}
            </Sheet>
        );
    }

    if (event.kind === 'exam' && event.exam) {
        const exam = event.exam;
        const facts = courseOf(line.courseMeetings ?? line.meetings, exam);
        const changes = changesOf(record, exam);
        const sheet = record?.sources.find(source => source.file === exam.source);
        return (
            <Sheet title={<><span className="tag">考试</span>{event.name}</>} {...dress} onClose={onClose}>
                {facts && <div className="meta">{courseLine({ credits: facts.credits, nature: facts.nature })}</div>}
                <div className="meta strong">{when} · {name || examPlace(exam)}{exam.campus && campus && exam.campus !== campus ? ` · ${exam.campus}校区` : ''}</div>
                {go}
                {changes.map(change => <div key={change.version} className="kv"><span className="k">{change.change === 'added' ? '新发布' : '改过'}</span><span className="v">{examVersionTime(record!.history.find(version => version.id === change.version)!)}{change.change === 'changed' && changeLines(change).map(text => <small key={text}>{text}</small>)}</span></div>)}
                <Together label="同考场" classes={exam.classes} people={exam.students} />
                {exam.note && <div className="kv"><span className="k">备注</span><span className="v">{exam.note}</span></div>}
                {teachers}
                {isRoom(event.room) && <a className="kv" href={whoLink('room', event.room!)}><span className="k">考场</span><span className="v">{name} 的课表</span><Chevron /></a>}
                {course}
                <button className="kv" onClick={onExams}><span className="k">考试</span><span className="v">全部考试 · {new Set(line.exams.map(item => item.course.code ?? item.course.name)).size} 门</span><Chevron /></button>
                {sheet && <div className="kv"><span className="k">来源</span>
                    <span className="v exam-links">
                        <a href={sheet.notice} target="_blank" rel="noreferrer">{sheet.published && examTime(sheet.published.slice(0, 10))} {guide.bulletin.label} ↗</a>
                        {sheet.url && sheet.url !== sheet.notice && <a href={sheet.url} target="_blank" rel="noreferrer" title={examFileName(sheet.file)}>{copy.fileLink} ↗</a>}
                    </span>
                </div>}
                {choices}
                {isMe && <button className="kv" onClick={async () => {
                    if (await requestConfirmation({
                        title: '不参加这场考试？', detail: '移除后将不再提醒，可在考试页恢复。',
                        accept: '不参加', cancel: '取消', destructive: true,
                    })) onSkipExam(event);
                }}><span className="k" /><span className="v danger">不参加这场考试</span></button>}
            </Sheet>
        );
    }

    const meeting = event.meeting;
    const left = meeting ? lessonsLeft(line.term, meeting, line.holidays, now, event.end) : 0;
    return (
        <Sheet title={event.name} {...dress} onClose={onClose}>
            {meeting && <div className="meta">{courseLine(meeting.course)}</div>}
            <div className="meta strong">{when}{name ? ` · ${name}` : ' · 课表没写地点'}</div>
            {go}
            {meeting && <div className="kv"><span className="k">周次</span><span className="v">{weeksText(meeting.weeks)}<small>{left ? `还剩 ${left} 次` : '已经上完'}</small></span></div>}
            {meeting && <Together label="合班" classes={meeting.classes} people={meeting.teaching_class.size} />}
            {teachers}
            {isRoom(event.room) && <a className="kv" href={whoLink('room', event.room!)}><span className="k">教室</span><span className="v">{name} 的课表</span><Chevron /></a>}
            {course}
            {sharingSlot(line, event).map(other => (
                <button key={other.id} className="kv" onClick={() => { const found = meetingAround(line, other.id, event.date); if (found) onOpen(found); }}>
                    <span className="k">同时段</span><span className="v">{courseName(other.course.name)}<small>{weeksText(other.weeks)} · 本周不上</small></span><Chevron />
                </button>
            ))}
            {meeting && <CourseExams meeting={meeting} exams={line.exams} onOpen={exam => {
                const sitting = eventsOn(line, exam.date).find(item => item.exam?.id === exam.id);
                if (sitting) onOpen(sitting);
            }} />}
            {/* A name of one's own for the course: 板块课 becomes the sport actually taken. One's own course is named where it was added. */}
            {isMe && meeting && !meeting.teaching_class.id.startsWith('custom:') && (naming === null
                ? <button className="kv" onClick={() => setNaming(event.name)}><span className="k">名称</span><span className="v">{event.name}</span><span className="text-action">编辑名称</span></button>
                : <><div className="kv rename">
                    <Input aria-label="课程显示名称" maxLength={60} autoFocus value={naming} onChange={change => setNaming(change.target.value)} onKeyDown={key => { if (key.key === 'Enter' && !key.nativeEvent.isComposing && naming.trim() && naming.trim() !== event.name) { onRename(event, naming.trim()); setNaming(null); } }} />
                    <TextAction disabled={!naming.trim() || naming.trim() === event.name} onClick={() => { onRename(event, naming.trim()); setNaming(null); }}>保存名称</TextAction>
                </div><TextAction muted onClick={() => setNaming(null)}>取消</TextAction>{line.names?.[courseIdentity(meeting)] && <TextAction muted onClick={() => { onRename(event, null); setNaming(null); }}>恢复原名</TextAction>}</>)}
            {choices}
            {isMe && meeting && onLast && <button className="kv" onClick={onLast.choose}><span className="k">结课</span><span className="v">{onLast.active ? '撤销最后一节课' : '设为最后一节课'}<small>只调整本学期我的这个教学班</small></span><Chevron /></button>}
            {isMe && <button className="kv" onClick={() => onHide(event)}><span className="k" /><span className="v danger">{meeting?.teaching_class.id.startsWith('custom:') ? '删除这门课' : '从我的课表移除'}</span></button>}
        </Sheet>
    );
}
