import { schedule as words } from '../../../../design/strings.json';
import { useState } from 'react';
import { Sheet } from '@/world/ui';
import { dateLabel, WEEKDAYS } from '@/world/time';
import { type Plan, type Projection, type Seat, type Lesson, hasPlan, when } from './model';
import { ExamReviews } from './ExamNotice';
import { parse, project, type Kind } from './reader';
import type { Personal } from './usePersonal';

const title = { exams: '个人考表', courses: '个人课表' };
function labels(plan: Plan, kind: Kind) {
    const exam = (r: Seat) => `${r.date} ${r.start}–${r.end} · ${r.name} · ${r.campus} ${r.location}`;
    const course = (r: Lesson) => `${r.name} · ${WEEKDAYS[r.weekday]} ${r.periods.join('–')} 节 · ${r.location} · 第 ${r.weeks.join('、')} 周 · ${r.teacher}`;
    return kind === 'exams' ? [...(plan.exams?.rows ?? []), ...(plan.exams?.added ?? [])].map(exam) : (plan.courses?.rows ?? []).map(course);
}
function description(plan: Plan | null) {
    return plan && hasPlan(plan) ? [
        plan.exams && `考表 ${plan.exams.rows.length} 场（${when(plan.exams.at)} 导入）`,
        plan.courses && `课表 ${plan.courses.rows.length} 行（${when(plan.courses.at)} 导入）`,
        Object.keys(plan.last ?? {}).length ? `${Object.keys(plan.last!).length} 门提前结课` : null,
    ].filter(Boolean).join(' · ') : '暂无个人日程';
}

interface Preview { before: Plan; after: Plan; kind: Kind; result: Projection }
function Changes({ preview }: { preview: Preview }) {
    const { before, after, kind, result } = preview;
    const previous = labels(before, kind), next = labels(after, kind);
    const removed = previous.filter(x => !next.includes(x));
    return <>
        <p><b>{title[kind]} · {next.length} {kind === 'exams' ? '场' : '行'}</b></p>
        <p>{kind === 'exams'
            ? `与当前公开表唯一吻合 ${result.matched.length} 场，待核对 ${result.exams.length - result.matched.length} 场。请逐项核实考试时间和考场。`
            : `共 ${result.meetings.length} 条上课安排，${result.local} 条仅使用个人记录。未排时间的「其他课程」不生成日程。`}</p>
        {kind === 'courses' && result.coursesPending && <p role="status">暂时无法读取全校课表，可先保存个人记录。联网后会重新核对教学班。</p>}
        {kind === 'exams' && <ExamReviews rows={result} />}
        {previous.length > 0 && <p className="danger">确认后将替换这份{title[kind]}。{kind === 'exams' ? '本次重新按新文件确定参加名单，手动补入和跳过的场次会重置。' : '手动增删课程和已设结课时间会保留。'}</p>}
        {removed.length > 0 && <div role="alert"><b>新文件不再包含以下 {removed.length} 项，请确认导出完整</b>
            {removed.map((label, i) => <p key={i} className="danger">{label}</p>)}</div>}
        <div className="personal-list">{next.map((label, i) => <p key={i}>{previous.length > 0 && !previous.includes(label) && <b>新增 · </b>}{label}</p>)}</div>
    </>;
}

export function PersonalSheet({ personal, term, onClose }: { personal: Personal; term: string; onClose: () => void }) {
    const { plan, enabled, account } = personal;
    const [preview, setPreview] = useState<Preview>();
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const [remote, setRemote] = useState<Awaited<ReturnType<Personal['exchange']>>>();
    const run = async (act: () => void | Promise<void>) => {
        setError(''); setBusy(true);
        try { await act(); }
        catch (e) { setError(e instanceof Error ? e.message : '操作失败，已保留本机记录。'); }
        finally { setBusy(false); }
    };
    const choose = (kind: Kind, file: File) => run(async () => {
        const after = await parse(kind, file, term, plan);
        setPreview({ before: plan, after, kind, result: await project(after) });
    });
    const save = (next: Plan) => { personal.save(next); onClose(); };
    return <Sheet title={preview ? '核对导入内容' : '我的日程'} onClose={onClose} className="personal-sheet">
        <p className="meta">{term} · {!enabled ? '只保存在本机' : personal.pending ? '等待同步' : '已开启个人日程同步'}</p>
        {error && <p className="danger" role="alert">{error}</p>}
        {busy && <p role="status">处理中…</p>}
        {preview ? <>
            <Changes preview={preview} />
            <div className="personal-actions"><button className="ib" onClick={() => setPreview(undefined)}>取消</button>
                <button className="ib" disabled={busy} onClick={() => run(() => {
                    if (JSON.stringify(preview.before) !== JSON.stringify(plan)) throw new Error('日程已更新，请重新选择文件。');
                    save(preview.after);
                })}>确认导入{title[preview.kind]}</button></div>
        </> : <>
            <a className="text-action" href="/search/?scope=course">添加课程</a>
            <p>{words.begin}</p>
            {(['exams', 'courses'] as Kind[]).map(kind => <section key={kind}>
                <b>{title[kind]}</b>
                <p>{words[kind]}</p>
                {kind === 'courses' && <details><summary>Excel 课表格式</summary><p>{words.sheet}</p></details>}
                {plan[kind] && <small>{when(plan[kind]!.at)} 导入 · {plan[kind]!.rows.length} {kind === 'exams' ? '场' : '行'}</small>}
                <div className="personal-actions">
                    <label className="ib">{plan[kind] ? '重新导入' : '选择'}{title[kind]}
                        <input type="file" disabled={busy} accept={kind === 'exams' ? '.xlsx' : '.pdf,.xlsx'} onChange={e => {
                            const file = e.target.files?.[0]; e.target.value = ''; if (file) void choose(kind, file);
                        }} /></label>
                    {plan[kind] && <button className="ib" onClick={() => {
                        if (window.confirm(`清除${title[kind]}？将恢复班级参考安排。原文件保留在你的设备上。`)) void run(() => save({ ...plan, [kind]: undefined }));
                    }}>清除此表</button>}
                </div>
            </section>)}
            {Object.entries(plan.last ?? {}).map(([id, end]) => <button key={id} className="kv" onClick={() => void run(() => {
                const last = { ...plan.last }; delete last[id]; save({ ...plan, last });
            })}><span className="v">{end.name}<small>最后一节 · {dateLabel(end.date)} 第 {end.period} 节止</small></span><span className="text-action">撤销结课</span></button>)}
            <section><b>文件留在这台设备上</b>
                <p>{words.privacy}清除浏览器数据会丢失仅存在本机的记录。</p>
                <small>本机 · {description(plan)}</small>
                {personal.issue && <p role="alert" className="danger">{personal.issue}</p>}
                {!account ? <p>访客日程只保存在本机，登录后使用独立的个人日程。</p>
                    : <div className="personal-actions">
                        <button className="ib" disabled={busy} onClick={() => run(async () => setRemote(await personal.exchange()))}>{enabled ? '管理同步' : '查看云端并选择是否同步'}</button>
                        {enabled && <button className="ib" onClick={() => run(() => { personal.stop(); setRemote(undefined); })}>停止同步</button>}
                    </div>}
                {remote && <>
                    <small>云端 · {description(remote.plan)}</small>
                    <div className="personal-actions">
                        {!enabled && !hasPlan(plan) && !remote.plan && <button className="ib" disabled={busy}
                            onClick={() => run(async () => { await personal.adopt(remote); onClose(); })}>开启本学期同步</button>}
                        {hasPlan(plan) && <button className="ib" disabled={busy} onClick={() => run(async () => {
                            if (window.confirm('用本机这份日程替换云端并开启同步？')) { await personal.upload(remote); onClose(); }
                        })}>使用本机并同步</button>}
                        {remote.plan && <button className="ib" disabled={busy} onClick={() => run(async () => {
                            if (window.confirm('用云端日程替换本机这一学期的个人日程并开启同步？')) { await personal.adopt(remote); onClose(); }
                        })}>使用云端并同步</button>}
                        {remote.plan && <button className="ib" disabled={busy} onClick={() => run(async () => {
                            if (window.confirm('清空云端并停止本机同步？本机记录保留，其他已同步设备下次联网会收到清空操作。')) { await personal.clear(remote); onClose(); }
                        })}>清空云端</button>}
                    </div>
                </>}
            </section>
        </>}
    </Sheet>;
}
