import { ManualExam } from './ManualExam';
import { BookOpen, CalendarMinus, Cloud, FileSpreadsheet, LockKeyhole, Plus, Search } from 'lucide-react';
import { Menu } from '@/me/Menu';
import { writtenPlace } from '@/world/exams';
import { CustomCourses } from '../CustomCourses';
import { DATA_RELEASE, SEMESTER } from '@/world/config';
import { schedule as words, importRows } from '../../../../design/strings.json';
import { useState } from 'react';
import { Sheet } from '@/ui/Sheet';
import { dateLabel, WEEKDAYS } from '@/world/time';
import { type Plan, type Projection, type Seat, type Lesson, effective, hasPlan, seats, when } from './model';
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
function description(plan: Plan | null) {
    return plan && hasPlan(plan) ? [
        plan.exams && '考表 ' + examCount(plan.exams),
        plan.courses && `课表 ${plan.courses.rows.length} 行（${when(plan.courses.at)} 导入）`,
        Object.keys(plan.last ?? {}).length ? `${Object.keys(plan.last!).length} 门提前结课` : null,
    ].filter(Boolean).join(' · ') : '暂无个人日程';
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

export type SchedulePage = 'schedule' | 'add' | Kind | 'last' | 'sync' | 'manual';
const title = { add: words.addLesson, manual: words.addExam, exams: '个人考表', courses: '个人课表', schedule: words.management, last: '提前结课', sync: '日程同步' };

export function ScheduleFromMenu({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
    const term = DATA_RELEASE.teaching;
    const personal = usePersonal(term);
    return <PersonalSheet key={personal.account} personal={personal} term={term} onClose={onClose} onBack={onBack} />;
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

export function PersonalSheet({ personal, term, start = 'schedule', onClose, onBack }: {
    personal: Personal; term: string; start?: SchedulePage; onClose: () => void; onBack?: () => void;
}) {
    const { plan, enabled, account } = personal;
    const [custom, setCustom] = useState(false);
    const [page, setPage] = useState<SchedulePage>(start);
    const [index, setIndex] = useState<number>();
    const [preview, setPreview] = useState<Preview>();
    const draft = useProjection(preview?.after);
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
    const ends = Object.entries(plan.last ?? {});
    const status = !enabled ? '仅本机' : personal.pending ? '等待同步' : '已开启';
    if (custom) return <CustomCourses term={term} weeks={SEMESTER.term.weeks.length} periods={SEMESTER.periods.length} onClose={onClose} />;
    const back = preview ? () => setPreview(undefined) : page === 'manual' && start !== 'manual' ? () => setPage('exams') : page !== start ? () => setPage('schedule') : onBack;
    const heading = page === 'manual' && index !== undefined ? words.editExam : preview ? '核对导入内容' : page === 'courses' || page === 'exams'
        ? (imported ? '管理' : '导入') + title[page] : title[page];
    const [year, next, part] = term.split('-');
    return <Sheet key={preview ? 'preview' : page} title={heading} onClose={onClose} className="personal-sheet"
        onBack={back && (() => { setError(''); back(); })}>
        <p className="term-label">{year}–{next} 学年 · 第{part === '1' ? '一' : '二'}学期</p>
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
                exams: { icon: FileSpreadsheet, open: () => setPage('exams'), note: plan.exams ? examCount(plan.exams) : words.examHint, detail: plan.exams ? '管理' : '导入' },
                courses: { icon: BookOpen, open: () => setPage('courses'), note: plan.courses ? `${when(plan.courses.at)} 导入` : words.courseHint, detail: plan.courses ? '管理' : '导入' },
                add: { icon: Plus, open: () => setPage('add') },
                last: { icon: CalendarMinus, open: () => setPage('last'), detail: ends.length ? `${ends.length} 门` : '未设置' },
                sync: { icon: Cloud, open: () => setPage('sync'), detail: status, note: personal.issue || undefined },
            }} />
            <p className="local-tip"><LockKeyhole size={16} aria-hidden />原文件只在本机读取。{!enabled && '清除浏览器数据会丢失仅保存在本机的日程。'}</p>
        </> : page === 'add' ? <Menu page="add" actions={{
            catalog: { icon: Search, href: '/search/?scope=course' },
            custom: { icon: Plus, open: () => setCustom(true) },
        }} /> : page === 'courses' || page === 'exams' ? <>
            {page === 'exams' && <div className="manual-exams">
                {(plan.exams?.added ?? []).map(effective).map((row, i) => <button key={i} className="kv" onClick={() => { setIndex(i); setPage('manual'); }}>
                    <span className="v">{row.name}<small>{row.date} {row.start}–{row.end} · {writtenPlace(row)}</small></span>
                    <span className="text-action">编辑</span>
                </button>)}
                <button className="text-action" onClick={() => { setIndex(undefined); setPage('manual'); }}>{words.addExam}</button>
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
            </div>
        </> : page === 'last' ? <>
            <p>{words.last}</p>
            {ends.map(([id, end]) => <button key={id} className="kv" onClick={() => void run(() => {
                const last = { ...plan.last }; delete last[id]; save({ ...plan, last });
            })}><span className="v">{end.name}<small>最后一节 · {dateLabel(end.date)} 第 {end.period} 节</small></span><span className="text-action">撤销结课</span></button>)}
        </> : <ScheduleSync personal={personal} busy={busy} run={run} close={onClose} />}
    </Sheet>;
}

function ScheduleSync({ personal, busy, run, close }: { personal: Personal; busy: boolean; run: (action: () => void | Promise<void>) => Promise<void>; close: () => void }) {
    const { plan, account, enabled } = personal;
    const [remote, setRemote] = useState<Awaited<ReturnType<Personal['exchange']>>>();
    return <>
        <p>{words.privacy}</p>
        <p>本机 · {description(plan)}</p>
        {personal.issue && <p role="alert" className="danger">{personal.issue}</p>}
        {!account ? <p>{words.guest}</p>
            : <div className="personal-actions">
                <button className="ib" disabled={busy} onClick={() => run(async () => setRemote(await personal.exchange()))}>{enabled ? '查看云端日程' : '比较本机和云端日程'}</button>
                {enabled && <button className="ib" onClick={() => run(() => { personal.stop(); setRemote(undefined); })}>停止同步</button>}
            </div>}
        {remote && <>
            <small>云端 · {description(remote.plan)}</small>
            <div className="personal-actions">
                {!enabled && !hasPlan(plan) && !remote.plan && <button className="ib" disabled={busy}
                    onClick={() => run(async () => { await personal.adopt(remote); close(); })}>开启本学期同步</button>}
                {hasPlan(plan) && <button className="ib" disabled={busy} onClick={() => run(async () => {
                    if (window.confirm('用本机这份日程替换云端并开启同步？')) { await personal.upload(remote); close(); }
                })}>以本机为准并同步</button>}
                {remote.plan && <button className="ib" disabled={busy} onClick={() => run(async () => {
                    if (window.confirm('用云端日程替换本机这一学期的个人日程并开启同步？')) { await personal.adopt(remote); close(); }
                })}>以云端为准并同步</button>}
                {remote.plan && <button className="ib" disabled={busy} onClick={() => run(async () => {
                    if (window.confirm('清空云端并停止本机同步？本机记录保留，其他已同步设备下次联网会收到清空操作。')) { await personal.clear(remote); close(); }
                })}>清空云端</button>}
            </div>
        </>}

    </>;
}
