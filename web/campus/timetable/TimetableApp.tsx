import { selectGroup } from './personal/selected';
import { SemesterChoice } from './SemesterChoice';
import { semesterOn } from '@/world/config';
import { validDay } from '@/world/semester';
import { PersonalSheet, type SchedulePage } from './personal/PersonalSheet';
import { ExamNotice, ExamAnnouncement } from './personal/ExamNotice';
import { attend } from './personal/reader';
import { usePersonal } from './personal/usePersonal';
import { endOf, affected } from '@/world/plan';
// The timetable: pick who, unfold along time. Everything on screen is in the address.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { updateExamAttendance, updateRun, updateTimetableEdits, writePreferences } from '@/world/preferences';
import { courseIdentity } from '@/world/courses';
import { usePreferences } from '@/app/usePreferences';
import { useTasks } from '@/app/useTasks';
import { LAYER_ORDER, visibleLine } from '@/world/layers';
import { eventsOn, lastLesson, toggleRun, weekOfDate, weekShown, type CampusEvent } from '@/world/events';
import { classExam } from '@/world/examAttendance';
import { examAgenda } from '@/world/exams';
import { academicData, type ExamRecord } from '@/world/data';
import { roomLabel } from '@/world/names';
import { addDays, dateLabel, daysBetween, momentNow, startOfWeek, WEEKDAYS, weekdayOf, type Moment } from '@/world/time';
import { useUrl, useWide } from '@/app/useUrl';
import { Back, Chevron } from '@/ui/Icons';
import { CampusHeader } from '@/app/CampusHeader';
import { parseWho, useTimeline, type Who } from './useTimeline';
import { schedule as words } from '../../../design/strings.json';
import { Button, Notice, Tabs } from '@hicancan/linen-ui';
import { layers as layerWords } from '../../../design/strings.json';
import { LayerSheet } from './LayerSheet';
import { DayView } from './views/DayView';
import { WeekView } from './views/WeekView';
import { TermView } from './views/TermView';
import { EventSheet } from './EventSheet';
import { PreviewDock } from './PreviewDock';
import { TaskSheet } from './TaskSheet';
import { ListView } from './views/ListView';
import { courseName } from '@/world/names';
import type { Task } from '@/world/tasks';
import { labCourseKey } from '@/world/labs';
import '../campus.css';

// The list is one's own: tasks by when they are due, exams among them.
const SCALES = [['day', '天'], ['week', '周'], ['term', '学期'], ['exam', '考试'], ['list', words.todo]] as const;
type Scale = typeof SCALES[number][0];
const whoTitle = (who: Exclude<Who, { type: 'me' }>) => who.type === 'teacher' ? `${who.id} 老师` : who.type === 'room' ? roomLabel(who.id) : who.id;

export default function TimetableApp() {
    const route = useUrl();
    const [now, setNow] = useState<Moment>(momentNow);
    useEffect(() => { const timer = setInterval(() => setNow(momentNow()), 30_000); return () => clearInterval(timer); }, []);
    const date = route.params.get('t') ?? '';
    const picked = validDay(date) ? date : null;
    const semester = semesterOn(picked ?? now.date).term.term;
    const focusTerm = useRef<string | null>(null);
    return <Timetable focusTerm={focusTerm} key={semester} semester={semester} route={route} now={now} picked={picked} />;
}

/** Remount the term's readers and editors together. Late results cannot spill into the next term. */
function Timetable({ semester, route, now, picked, focusTerm }: {
    focusTerm: RefObject<string | null>;
    semester: string; route: ReturnType<typeof useUrl>; now: Moment; picked: string | null;
}) {
    const { params, set } = route;
    const { prefs, ready } = usePreferences();
    const wide = useWide();
    const { loadExamRecord, examsPublished } = academicData(semester);
    const active = semesterOn(now.date).term.term;
    const selectSemester = (start: string) => {
        const target = semesterOn(start).term.term;
        if (target === semester) return;
        focusTerm.current = page.current?.querySelector('.termmode :focus-visible') ? target : null;
        set({ t: target === active ? now.date : start, preview: null }, { push: true });
    };
    const who = useMemo(() => parseWho(params.get('who')), [params]);
    const scale = SCALES.find(([key]) => key === params.get('scale'))?.[0] ?? (wide ? 'week' : 'day');
    const termMode = params.get('mode');
    const preview = params.get('preview');
    const tasks = useTasks();
    const personal = usePersonal(who.type === 'me' ? semester : '', prefs.class);
    const [selectionFailed, setSelectionFailed] = useState(false);
    const [layering, setLayering] = useState(false);
    const [manage, setManage] = useState<SchedulePage>();
    const [reference, setReference] = useState(false);
    const { loaded, error, previewRows } = useTimeline(who, prefs, ready, preview, tasks, personal, semester);
    const reviewCount = personal.rows.pending;
    const [attendanceError, setAttendanceError] = useState('');
    const manager = manage && <PersonalSheet key={personal.account} start={manage} prefs={prefs} loaded={loaded} personal={personal} term={semester} onClose={() => setManage(undefined)} />;
    const [open, setOpen] = useState<CampusEvent | null>(null);
    useEffect(() => { setOpen(null); setReference(false); }, [personal.account, personal.plan.exams]);
    // A task is opened by its id, so the sheet always shows it as it now is.
    const [taskId, setTaskId] = useState<string | null>(null);
    const classId = who.type === 'me' ? prefs.class ?? null : who.type === 'class' ? who.id : null;
    const withRecord = !!classId || scale === 'exam';
    const [log, setLog] = useState<{ id: string | null; record: ExamRecord }>();
    const record = log && log.id === classId ? log.record : null;
    const [recordFailed, setRecordFailed] = useState(false);
    const [recordAttempt, setRecordAttempt] = useState(0);
    useEffect(() => {
        let live = true; setLog(undefined); setRecordFailed(false);
        if (withRecord) void loadExamRecord(classId).then(next => { if (live) setLog({ id: classId, record: next }); }).catch(() => { if (live) setRecordFailed(true); });
        return () => { live = false; };
    }, [classId, withRecord, recordAttempt]);

    const page = useRef<HTMLDivElement>(null);
    // A semester owns its readers, so a switch unmounts even the focused radio.
    // Only resume a keyboard selection, and only if focus did not move while loading.
    useLayoutEffect(() => {
        if (!focusTerm.current || (!loaded && !error && !personal.fault)) return;
        if (focusTerm.current === semester && document.activeElement === document.body)
            page.current?.querySelector<HTMLElement>('.termmode [aria-checked=true]')?.focus({ preventScroll: true });
        focusTerm.current = null;
    }, [semester, loaded, error, personal.fault, focusTerm]);
    // Pinching, or ctrl with the wheel, moves between day, week and term.
    const stepScale = useCallback((direction: number) => {
        if (scale === 'list' || scale === 'exam') return;
        const order = ['day', 'week', 'term'] as const;
        const next = order[order.indexOf(scale) + direction];
        if (next) set({ scale: next, mode: null });
    }, [scale, set]);
    useEffect(() => {
        const element = page.current;
        if (!element) return;
        let last = 0;
        const step = (direction: number) => { const time = performance.now(); if (time - last > 450) { last = time; stepScale(direction); } };
        const wheel = (event: WheelEvent) => { if (event.ctrlKey && scale !== 'list') { event.preventDefault(); step(event.deltaY > 0 ? 1 : -1); } };
        const points = new Map<number, [number, number]>();
        let span = 0;
        const distance = () => { const [a, b] = [...points.values()]; return Math.hypot(a![0] - b![0], a![1] - b![1]); };
        const down = (event: PointerEvent) => { points.set(event.pointerId, [event.clientX, event.clientY]); if (points.size === 2) span = distance(); };
        const move = (event: PointerEvent) => {
            if (!points.has(event.pointerId)) return;
            points.set(event.pointerId, [event.clientX, event.clientY]);
            if (points.size === 2 && span) { const d = distance(); if (d / span < .72) { step(1); span = d; } else if (d / span > 1.38) { step(-1); span = d; } }
        };
        const up = (event: PointerEvent) => { points.delete(event.pointerId); if (points.size < 2) span = 0; };
        element.addEventListener('wheel', wheel, { passive: false });
        element.addEventListener('pointerdown', down);
        element.addEventListener('pointermove', move);
        element.addEventListener('pointerup', up);
        element.addEventListener('pointercancel', up);
        return () => { element.removeEventListener('wheel', wheel); element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move); element.removeEventListener('pointerup', up); element.removeEventListener('pointercancel', up); };
    }, [scale, stepScale]);
    // One key for each view, as calendars have them: D 天, W 周, S 学期, L 待办, and T back to today.
    const sheetOpen = layering || manage || open !== null || taskId !== null;
    useEffect(() => {
        const keys: Record<string, Scale> = { d: 'day', w: 'week', s: 'term', e: 'exam', l: 'list' };
        const press = (event: KeyboardEvent) => {
            if (sheetOpen || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
            if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
            const key = event.key.toLowerCase();
            if (key === 't') { set({ t: momentNow().date, preview: null }); event.preventDefault(); return; }
            const next = keys[key];
            if (!next || (next === 'list' && who.type !== 'me')) return;
            set({ scale: next, mode: null });
            event.preventDefault();
        };
        window.addEventListener('keydown', press);
        return () => window.removeEventListener('keydown', press);
    }, [sheetOpen, set, who.type]);

    const display = useMemo(() => loaded ? visibleLine(loaded.line, who.type === 'me' ? prefs.hiddenLayers : []) : null, [loaded, who.type, prefs.hiddenLayers]);
    if (who.type === 'me' && personal.fault) return <div className="sd page campus-entry"><div className="wrap">
        <p role="alert">{personal.fault}</p><button className="ib" onClick={() => location.reload()}>重试</button>
        <button className="ib" onClick={() => setManage('schedule')}>{words.management}</button>{manager}</div></div>;
    if (!loaded || !display) return <div className="sd page campus-entry timetable-page" aria-busy="true"><div className="wrap"><CampusHeader className="ph"><h1>{words.title}</h1></CampusHeader></div></div>;

    const { term } = loaded;
    const unconfigured = who.type === 'me' && !prefs.class && !personal.plan.courses && !personal.plan.exams &&
        !loaded.uncut.length && !preview && !loaded.loading && !error;
    const showClass = Boolean(reference && scale === 'exam' && who.type === 'me' && personal.plan.exams && loaded.reference.length);
    const line = showClass ? { ...loaded.line, exams: loaded.reference, skippedExams: [] } : loaded.line;
    const isMe = who.type === 'me';
    // A week opened as "now" shows what is left of this one, or the next one once this is over.
    const suggested = scale === 'week' && !picked ? weekShown(display, now) : now.date;
    const day = picked ?? (semesterOn(suggested).term.term === semester ? suggested : now.date);
    const ahead = picked ? 0 : daysBetween(startOfWeek(now.date), startOfWeek(day)) / 7;
    const dates = loaded.calendar.find(c => c.start === term.weeks[0]?.start);
    const inTerm = (date: string) => !dates || (dates.start <= date && date <= dates.end);
    const week = inTerm(day) ? weekOfDate(term, day) : null;
    const nowWeek = inTerm(now.date) ? weekOfDate(term, now.date) : null;
    const duration = dates?.weeks ?? term.weeks.length;
    const last = scale === 'term' ? lastLesson(line) : null;
    const hidden = isMe && LAYER_ORDER.every(kind => prefs.hiddenLayers?.includes(kind));
    const empty = hidden && (scale === 'day' || scale === 'week') && !previewRows.length;
    const monday = startOfWeek(day);
    const yearName = `${term.year}–${term.year + 1} 学年`;
    const title = !isMe ? whoTitle(who) : scale === 'list' ? words.todo : scale === 'exam' ? '考试' : scale === 'term' ? yearName : scale === 'week' ? (week ? `第 ${week} 周` : '假期') : `${dateLabel(day)} ${WEEKDAYS[weekdayOf(day)]}`;
    const pending = line.tasks.filter(task => !task.parent && !task.done).length;
    const { upcoming } = examAgenda(line.exams, now);
    const examsAhead = upcoming.length;
    // The list's subtitle counts what is on it: things to do, and exams still ahead.
    const subtitle = scale === 'list' ? [pending ? `${pending} 项待办` : '暂无待办', examsAhead ? `${examsAhead} 场考试待考` : ''].filter(Boolean).join(' · ')
        : scale === 'exam' ? (isMe ? yearName : examsPublished ? `公开考表 · 显示 ${examsAhead} 场` : words.examUnpublished) : scale === 'term'
        ? `${nowWeek ? `第 ${nowWeek} / ${duration} 周` : `${duration} 周`}${last ? ` · 课上到 ${dateLabel(last)}` : ''}`
        : scale === 'week' ? `${ahead === 1 ? '下周 · ' : ahead > 1 ? `${ahead} 周后 · ` : ''}${dateLabel(monday)} – ${dateLabel(addDays(monday, 6))}` : week ? `第 ${week} 周` : '假期';
    const showShift = (scale === 'day' || scale === 'week') && !(scale === 'day' && !wide);
    const shift = (direction: number) => {
        const t = addDays(day, direction * (scale === 'week' ? 7 : 1));
        set({ t, ...(semesterOn(t).term.term !== semester && { preview: null }) });
    };
    const openEvent = (event: CampusEvent) => setOpen(event);
    const openTask = (task: Task) => setTaskId(task.id);
    const editing = taskId ? line.tasks.find(task => task.id === taskId) ?? null : null;
    const courses = new Map(line.meetings.map(meeting => [courseIdentity(meeting), courseName(meeting.course.name)]));

    const mine = {
        hideCourse: (id: string) => id.startsWith('custom:') ? updateTimetableEdits(term.term, edits => ({ ...edits, custom: (edits.custom ?? []).filter(course => `custom:${course.id}` !== id) })) : updateTimetableEdits(term.term, edits => edits.added.includes(id)
            ? { ...edits, added: edits.added.filter(item => item !== id) } : { ...edits, hidden: [...edits.hidden, id] }),
        examChoices: (choices: Record<string, boolean>) => {
            setAttendanceError('');
            const mine = personal.rows.exams.filter(e => Object.hasOwn(choices, e.id));
            if (mine.length) void attend(personal.plan, mine, choices).then(personal.save)
                .catch(error => setAttendanceError(error instanceof Error ? error.message : '未能保存，请再试一次。'));
            const shared = Object.fromEntries(loaded.reference.filter(e => Object.hasOwn(choices, e.id)).map(e => [classExam(e), choices[e.id]!]));
            if (prefs.class && Object.keys(shared).length) updateExamAttendance(term.term, prefs.class, shared);
        },
        labs: (key: 'skip' | 'drop', value: string) => writePreferences(current => ({ ...current, labs: { ...current.labs, [key]: [...new Set([...(current.labs?.[key] ?? []), value])] } })),
    };

    const lesson = open?.meeting;
    const ends = personal.plan.last ?? {};
    const ending = lesson && open && isMe ? {
        active: Boolean(ends[lesson.teaching_class.id]),
        choose: () => {
            const id = lesson.teaching_class.id;
            const bounds = { ...ends };
            if (bounds[id]) delete bounds[id];
            else {
                const end = endOf(lesson, open.date);
                const changes = affected(term, loaded.uncut, line.holidays, id, end);
                if (!window.confirm(`将 ${end.name} 的 ${open.date} 第 ${end.period} 节设为最后一节？\n保留本次课，隐藏后续 ${changes.length} 次上课，实验和考试不变。\n${changes.slice(0, 6).join('\n')}`)) return;
                bounds[id] = end;
            }
            personal.save({ ...personal.plan, last: bounds }); setOpen(null);
        },
    } : undefined;
    const dateNav = showShift ? (
        <div className="time-nav" role="group" aria-label="日期切换">
            <button aria-label="上一个" onClick={() => shift(-1)}><Back /></button>
            <button onClick={() => set({ t: now.date, preview: null })}>今天</button>
            <button aria-label="下一个" onClick={() => shift(1)}><Chevron /></button>
        </div>
    ) : null;

    return (
        <div className="sd page campus-entry timetable-page" data-scale={scale} ref={page}>
            {/* One width for every scale: the title, buttons and tabs stay put when switching. */}
            <div className="wrap">
                <header className="ph">
                    <div className="ph-lead">
                        {!isMe && <CampusHeader><button className="back" onClick={() => set({ who: null, scale: null, preview: null }, { push: true })}><Back />我的课表</button></CampusHeader>}
                        {isMe ? <CampusHeader><h1>{title}</h1></CampusHeader> : <h1>{title}</h1>}
                        <div className="ph-sub">
                            <div className="date-caption">
                                {scale !== 'term' && scale !== 'list' &&
                                    <SemesterChoice selected={term.weeks[0]!.start} active={active} onSelect={selectSemester} />}
                                <span>{subtitle}{isMe && wide && scale !== 'exam' && prefs.class ? ` · ${prefs.class}` : ''}</span>
                            </div>
                            {isMe && !wide && <button className="text-action ph-manage" onClick={() => setManage('schedule')}>{words.management}</button>}
                        </div>
                    </div>
                    {isMe && wide && <div className="acts">
                        <button className="ib" onClick={() => setManage('schedule')}>{words.management}</button>
                    </div>}
                </header>
                <div className="tabs-bar">
                    <Tabs className="scale-tabs" label={words.views} selected={scale}
                        items={SCALES.filter(([key]) => key !== 'list' || isMe).map(([key, label]) => ({
                            key, label: <span title={label + ' · 按 ' + ({ day: 'D', week: 'W', term: 'S', exam: 'E', list: 'L' })[key]}>{label}</span>,
                        }))}
                        onSelect={key => set({ scale: key, mode: null })} />
                    {(wide || scale === 'week') && dateNav}
                </div>
                {!wide && scale !== 'week' && dateNav && <div className="view-nav">{dateNav}</div>}
                {isMe && attendanceError && <p role="alert">{attendanceError}</p>}
                {selectionFailed && preview && <p role="alert">没能保存这门课，请检查浏览器可用空间后再试。</p>}
                {error && <p role="status" className="fine">{error} <button className="text-action" onClick={loaded.retry}>{words.retry}</button></p>}
                {isMe && personal.rows.coursesPending && <p role="status">全校课表暂时无法读取，正在使用你导入的课表。</p>}
                {isMe && personal.issue && <button className="text-action" onClick={() => setManage('sync')}>{personal.issue}</button>}
                {isMe && scale === 'exam' && <ExamNotice courses={loaded.uncut} known={loaded.line} record={record} personal={personal} term={term.term} reference={loaded.reference} showClass={showClass} onSwitch={() => setReference(!showClass)} upcoming={upcoming} hidden={line.skippedExams?.length ?? 0} classId={classId} onManage={() => setManage('exams')} />}
                {!isMe && scale === 'exam' && <ExamAnnouncement term={term.term} />}
                {isMe && scale !== 'exam' && reviewCount > 0 && <button className="text-action danger" onClick={() => set({ scale: 'exam' })}>有 {reviewCount} 场考试待核对</button>}
                {layering && <LayerSheet prefs={prefs} onClose={() => setLayering(false)} />}
                {empty && <Notice
                    action={<Button variant="text" onClick={() => setLayering(true)}>{layerWords.choose}</Button>}>
                    {layerWords.hidden}
                </Notice>}
                {!empty && scale === 'day' && <DayView line={display} attending={line} day={day} now={now} isMe={isMe} record={record} order={prefs.layers ?? LAYER_ORDER} onPick={date => set({ t: date === now.date ? null : date })} onOpen={openEvent} onTask={openTask} />}
                {!empty && scale === 'week' && <WeekView unconfigured={unconfigured} onDay={date => set({ scale: 'day', t: date, preview: null }, { push: true })} onLayers={isMe ? () => setLayering(true) : undefined} line={display} attending={line} day={day} now={now} wide={wide} record={record} previewRows={previewRows} order={prefs.layers ?? LAYER_ORDER} onOpen={openEvent} onTask={openTask} />}
                {scale === 'list' && isMe && <ListView line={line} now={now} courses={courses} onTask={openTask} onOpen={openEvent} />}
                {(scale === 'term' || scale === 'exam') && <TermView onLayers={() => setLayering(true)} terms={loaded.calendar} runRule={loaded.run} runLink={loaded.runLink} notice={loaded.notice} display={display} key={`${scale}:${term.term}:${classId}`} examScope={isMe && classId ? `${term.term}:${personal.plan.exams && !showClass ? 'personal' : 'class'}:${classId}` : undefined} line={line} now={now} isMe={isMe && !showClass} record={classId ? record : null} recordFailed={recordFailed} onRecordRetry={() => setRecordAttempt(current => current + 1)} practice={loaded.classInfo?.practice ?? []} examPage={scale === 'exam'} mode={termMode === 'run' ? 'run' : 'course'} onSemester={selectSemester} onMode={next => set({ mode: next === 'course' ? null : next })} onExams={() => set({ scale: 'exam', mode: null }, { push: true })} onPick={date => set({ t: date, scale: 'week', mode: null }, { push: true })} onOpen={openEvent} onExamChoices={mine.examChoices} />}
                {preview && previewRows.length > 0 && <PreviewDock rows={previewRows} mine={line.meetings} week={week} added={prefs.timetable?.[term.term]?.added.includes(preview) ?? false}
                    onCancel={() => { setSelectionFailed(false); set({ preview: null }); }}
                    onAdd={() => {
                        try { selectGroup(term.term, previewRows); setSelectionFailed(false); set({ preview: null }); }
                        catch { setSelectionFailed(true); }
                    }} />}
            </div>
            {manager}
            {editing && <TaskSheet key={editing.id} task={editing} line={line} onClose={() => setTaskId(null)} />}
            {open && <EventSheet event={open} line={line} now={now} isMe={isMe && !showClass} onLast={ending} record={record} campus={loaded.classInfo?.campus ?? null} order={(prefs.layers ?? LAYER_ORDER).filter(kind => !isMe || scale === 'exam' || scale === 'list' || !prefs.hiddenLayers?.includes(kind))} onClose={() => setOpen(null)} onOpen={setOpen}
                onSkipLab={event => { mine.labs('skip', event.lab!.id); setOpen(null); }}
                onRename={(event, name) => { const id = courseIdentity(event.meeting!); const next = updateTimetableEdits(term.term, edits => { const names = { ...edits.names }; if (name) names[id] = name; else delete names[id]; return { ...edits, names: Object.keys(names).length ? names : undefined }; }); setOpen(eventsOn({ ...line, names: next.timetable?.[term.term]?.names }, event.date).find(item => item.id === event.id) ?? event); }}
                onDropLab={event => { mine.labs('drop', labCourseKey(event.lab!)); setOpen(null); }}
                onHide={event => { mine.hideCourse(event.meeting!.teaching_class.id); setOpen(null); }}
                onSkipExam={event => { mine.examChoices({ [event.exam!.id]: false }); setOpen(null); }}
                onUnplan={() => { updateRun(term.term, line.run!.rule, { days: toggleRun(line.run!.days, open.date) }); setOpen(null); }}
                onPlan={() => { setOpen(null); set({ scale: 'term', mode: 'run' }, { push: true }); }}
                onExams={() => { setOpen(null); set({ scale: 'exam', mode: null }, { push: true }); }} />}
        </div>
    );
}

