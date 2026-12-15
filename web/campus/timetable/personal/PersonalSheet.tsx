import { ScheduleSync } from './ScheduleSync';
import { ManualExam } from './ManualExam';
import { BookOpen, CalendarDays, Cloud, FileSpreadsheet, LockKeyhole, Users, FlaskConical, Footprints, CalendarArrowDown, Layers } from 'lucide-react';
import { Menu } from '@/me/Menu';
import { writtenPlace } from '@/world/exams';
import { ClassPicker } from '../ClassPicker';
import { updateRun, type Preferences } from '@/world/preferences';
import { useTasks } from '@/app/useTasks';
import { CalendarSheet } from '../CalendarSheet';
import { LayerSheet } from '../LayerSheet';
import { LabSettings } from '../LabSettings';
import { useTimeline, type Loaded } from '../useTimeline';
import { CourseManager } from '../CourseManager';
import { semesterOn } from '@/world/config';
import { useUrl } from '@/app/useUrl';
import { validDay } from '@/world/semester';
import { momentNow as campusNow } from '@/world/time';
import { schedule as words, importRows } from '../../../../design/strings.json';
import { useState } from 'react';
import { Sheet } from '@/ui/Sheet';
import { WEEKDAYS } from '@/world/time';
import { type Plan, type Projection, type Seat, type Lesson, effective, seats, when } from '@/world/plan';
import { ExamReviews } from './ExamReviews';
import { Registrar } from './ExamNotice';
import { forgetExams, parse, type Kind, type ImportChange } from './reader';
import { usePersonal, useProjection, type Personal } from './usePersonal';

function labels(plan: Plan, kind: Kind) {
    const exam = (r: Seat) => `${r.date} ${r.start}–${r.end} · ${r.name} · ${writtenPlace(r)}`;
    const course = (r: Lesson) => `${r.name} · ${WEEKDAYS[r.weekday]} ${r.periods.join('–')} 节 · ${r.location} · 第 ${r.weeks.join('、')} 周 · ${r.teacher}`;
    return kind === 'exams' ? seats(plan).map(effective).map(exam) : (plan.courses?.rows ?? []).map(course);
}
function examCount(exams: NonNullable<Plan['exams']>) {
    return [exams.at && when(exams.at) + ' 导入 ' + exams.rows.length + ' 场', exams.added?.length && '手动添加 ' + exams.added.length + ' 场'].filter(Boolean).join(' · ');
}

interface Preview { before: Plan; after: Plan; changes: ImportChange[]; kind: Kind }
function Changes({ preview, result, term, onChange, onBusy }: {
    preview: Preview; result: Projection; term: string; onChange: (next: Plan) => void; onBusy: (busy: boolean) => void;
}) {
    const { before, after, changes, kind } = preview;
    const pending = result.pending;
    const prior = seats(before);
    const previous = labels(before, kind), next = labels(after, kind);
    return <>
        <p><b>{title[kind]} · {next.length} {kind === 'exams' ? '场' : '行'}</b></p>
        {kind === 'exams' ? !result.unavailable && <p role="status">
            {[result.matched.length > 0 && result.matched.length + ' ' + words.reviewMatched,
                pending > 0 && pending + ' ' + words.reviewPending].filter(Boolean).join('，')}{pending > 0 && '。' + words.reviewLater}
        </p> : <p>共 {result.meetings.length} 条上课安排，{result.local} 条仅使用个人记录。未排时间的「其他课程」不生成日程。</p>}
        {kind === 'courses' && result.coursesPending && <p role="status">全校课表暂时无法读取。可以先保存个人课表，之后仍可标记最后一节课。</p>}
        {kind === 'exams' && <ExamReviews rows={result} term={term} plan={after} onChange={onChange} onBusy={onBusy} />}
        {previous.length > 0 && <p className="fine lead">{kind === 'exams' ? words.examReplace : words.courseReplace}</p>}
        <div className="personal-list">{changes.map((row, index) => <div key={index} className="import-row">
            {previous.length > 0 && <b className={row.recheck || row.kind === 'removed' ? 'danger' : undefined}>
                {importRows[row.kind]}{row.hidden && ' · ' + words.stillHidden}
            </b>}
            <p>{row.after === null ? previous[row.before!] : next[row.after]}</p>
            {row.kind === 'changed' && <small>{words.priorTime} · {previous[row.before!]}</small>}
            {row.recheck && <p role="alert" className="danger">{row.kind === 'manual' ? words.checkManual : row.before !== null && prior[row.before]?.confirmation ? words.reviewChanged : words.checkChange}</p>}
        </div>)}</div>
    </>;
}

export type SchedulePage = 'schedule' | 'exams' | 'sync';
type Page = SchedulePage | 'class' | 'courses' | 'lessons' | 'manual' | 'labs' | 'calendar' | 'layers';
const title = { manual: words.addExam, exams: '个人考表', courses: '个人课表', schedule: words.management, sync: '日程同步' };

const me = { type: 'me' } as const;

export function ScheduleFromMenu({ onClose, onBack, prefs }: { prefs: Preferences; onClose: () => void; onBack: () => void }) {
    const { params } = useUrl();
    const date = params.get('t') ?? '';
    const term = semesterOn(validDay(date) ? date : campusNow().date).term.term;
    const personal = usePersonal(term, prefs.class);
    const { loaded } = useTimeline(me, prefs, true, null, useTasks(), personal);
    return <PersonalSheet key={personal.account + term} personal={personal} term={term} prefs={prefs} loaded={loaded} onClose={onClose} onBack={onBack} />;
}

function Guide({ kind }: { kind: Kind }) {
    const exam = kind === 'exams';
    return <>
        <Registrar />
        <ol className="import-guide">
            <li>{exam ? words.examStart : words.courseStart}</li>
            <li>{words[kind]}</li>
            <li>{exam ? words.examFile : words.courseFile}</li>
        </ol>
        <p className="local-tip"><LockKeyhole size={16} aria-hidden />{words.local}</p>
    </>;
}

export function PersonalSheet({ personal, term, prefs, loaded, start = 'schedule', onClose, onBack }: {
    personal: Personal; term: string; prefs: Preferences; loaded: Loaded | null; start?: SchedulePage; onClose: () => void; onBack?: () => void;
}) {
    const { plan } = personal;
    const [page, setPage] = useState<Page>(start);
    const [index, setIndex] = useState<number>();
    const [preview, setPreview] = useState<Preview>();
    const draft = useProjection(term, preview?.after, prefs.class);
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const run = async (act: () => void | Promise<void>) => {
        setError(''); setBusy(true);
        try { await act(); }
        catch (e) { setError(e instanceof Error ? e.message : '操作失败，已保留本机记录。'); }
        finally { setBusy(false); }
    };
    const choose = (kind: Kind, file: File) => run(async () => {
        const { next: after, changes } = await parse(kind, file, term, plan);
        setPreview({ before: plan, after, changes, kind });
    });
    const save = (next: Plan) => { personal.save(next); onClose(); };
    const imported = page === 'exams' || page === 'courses' ? plan[page] : undefined;
    const { class: classId } = prefs;
    const home = () => setPage('schedule');
    const rule = loaded?.run;
    const runOn = !!loaded?.line.run;
    if (page === 'labs') return <LabSettings loaded={loaded} prefs={prefs} onBack={home} onClose={onClose} />;
    if (page === 'layers') return <LayerSheet prefs={prefs} onBack={home} onClose={onClose} />;
    if (page === 'calendar') {
        if (!loaded || personal.fault) return <Sheet title="导出到日历" onClose={home}>
            <p role="status">{personal.fault || '正在读取本机日程…'}</p></Sheet>;
        return <CalendarSheet line={loaded.line} className={plan.courses || plan.exams ? '我的日程' : classId ?? '我的日程'}
            calendar={loaded.calendar} unavailable={loaded.unavailable} loading={loaded.loading} prefs={prefs} onClose={home} />;
    }
    const status = personal.account ? personal.status : '未登录';
    if (page === 'class') return <Sheet menu="class" title={words.chooseClass} onBack={home} onClose={onClose}>
        <ClassPicker term={term} onPicked={onClose} />
    </Sheet>;
    if (page === 'lessons') return <CourseManager personal={personal} onBack={home} onClose={onClose} />;
    const back = preview ? () => setPreview(undefined) : page === 'manual' ? () => setPage('exams') : page !== start ? () => setPage('schedule') : onBack;
    const heading = page === 'manual' && index !== undefined ? words.editExam : preview ? '核对导入内容' : page === 'courses' || page === 'exams'
        ? (imported ? '管理' : '导入') + title[page] : title[page];
    const [year, next, part] = term.split('-');
    return <Sheet menu={preview || page === 'manual' || page === 'sync' && personal.conflict ? undefined : page}
        key={preview ? 'preview' : page} title={heading} onClose={onClose} className="personal-sheet"
        onBack={back && (() => { setError(''); back(); })}>
        {page !== 'sync' && <p className="term-label">{year}–{next} 学年 · 第{part === '1' ? '一' : '二'}学期</p>}
        {error && <p className="danger" role="alert">{error}</p>}
        {busy && <p role="status">处理中…</p>}
        {page === 'manual' ? <ManualExam term={term} plan={plan} index={index} busy={busy}
            onSave={next => void run(async () => save(await next))} /> : preview ? <>
            {draft.error ? <p role="alert">{draft.error}</p> : draft.ready
                ? <Changes preview={preview} result={draft.rows} term={term} onBusy={setBusy}
                    onChange={after => setPreview(current => current === preview ? { ...current, after } : current)} /> : <p role="status">正在读取个人日程…</p>}
            <div className="personal-actions"><button className="ib" disabled={busy} onClick={() => { setPreview(undefined); setError(''); }}>取消</button>
                <button className="ib primary" disabled={busy || !draft.ready || !!draft.error} onClick={() => run(() => {
                    if (JSON.stringify(preview.before) !== JSON.stringify(plan)) throw new Error('日程已更新，请重新选择文件。');
                    const file = preview.after.courses;
                    save(preview.kind === 'courses' && file
                        ? { ...preview.after, courses: { ...file, rows: draft.rows.resolved } }
                        : preview.after);
                })}>确认导入{title[preview.kind]}</button></div>
        </> : page === 'schedule' ? <>
            <Menu page="schedule" actions={{
                class: { icon: Users, open: () => setPage('class'), detail: classId || '未选择' },
                lessons: { icon: BookOpen, open: () => setPage('lessons'), note: words.courseActions },
                labs: classId ? { icon: FlaskConical, open: () => setPage('labs') } : undefined,
                run: rule ? { icon: Footprints, checked: !!runOn, open: () => updateRun(term, rule, { on: !runOn }),
                    detail: runOn ? `${rule.required} 次` : undefined } : undefined,
                layers: { icon: Layers, open: () => setPage('layers') },
                calendar: { icon: CalendarArrowDown, open: () => setPage('calendar'), detail: '.ics' },
                courses: { icon: CalendarDays, open: () => setPage('courses'),
                    note: plan.courses ? when(plan.courses.at) + ' 导入' : words.courseHint },
                exams: { icon: FileSpreadsheet, open: () => setPage('exams'), note: plan.exams ? examCount(plan.exams) : words.examHint },
                sync: { icon: Cloud, open: () => setPage('sync'), detail: status },
            }} />
        </> : page === 'courses' || page === 'exams' ? <>
            {page === 'exams' && !!plan.exams?.added?.length && <div className="manual-exams">
                {(plan.exams?.added ?? []).map(effective).map((row, i) => <button key={i} className="kv" onClick={() => { setIndex(i); setPage('manual'); }}>
                    <span className="v">{row.name}<small>{row.date} {row.start}–{row.end} · {writtenPlace(row)}</small></span>
                    <span className="text-action">编辑</span>
                </button>)}
            </div>}
            {imported?.at && <p>上次导入于 {when(imported.at)} · {imported.rows.length} {page === 'exams' ? '场考试' : '条上课安排'}</p>}
            <Guide kind={page} />
            <div className="personal-actions">
                <label className="ib primary">{imported?.at ? '重新导入' : '选择'}{title[page]}
                    <input type="file" disabled={busy} accept={page === 'exams' ? '.xlsx,.txt,.dbf' : '.pdf'} onChange={e => {
                        const file = e.target.files?.[0]; e.target.value = ''; if (file) void choose(page, file);
                    }} /></label>
                {imported?.at && <button className="text-action danger" disabled={busy} onClick={() => {
                    if (!window.confirm('移除导入的' + title[page] + '？手动添加的安排和原文件都会保留。')) return;
                    void run(async () => save(page === 'exams' ? await forgetExams(plan) : { ...plan, courses: undefined }));
                }}>清除{title[page]}</button>}
                {page === 'exams' && <button className="text-action" data-action="manual" onClick={() => { setIndex(undefined); setPage('manual'); }}>{words.addExam}</button>}
            </div>
        </> : <ScheduleSync personal={personal} busy={busy} run={run} labels={labels} />}
    </Sheet>;
}
