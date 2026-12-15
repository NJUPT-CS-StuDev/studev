import './personal.css';
import { Info } from 'lucide-react';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { schedule as words } from '../../../../design/strings.json';
import { useMemo, useState } from 'react';
import { AddSitting, RelatedExams } from './RelatedExams';
import type { Timeline } from '@/world/events';
import type { Exam, TeachingMeeting } from '@/world/facts';
import type { ExamRecord } from '@/world/data';
import { examTime, writtenPlace } from '@/world/exams';
import { seatOf, when, type Projection } from './model';
import type { Personal } from './usePersonal';

const announcement = `studev:exam-notice:${words.noticeTerm}`;
const label = (e: Exam) => `${e.course.name} · ${e.date} ${e.start}–${e.end} · ${writtenPlace(e)}`;

export function Registrar({ record }: { record?: ExamRecord | null }) {
    const sources = record?.sources ?? [];
    const day = sources.map(s => s.published?.slice(0, 10)).filter(Boolean).sort().at(-1);
    const notices = [...new Set(sources.filter(s => day && s.published?.startsWith(day)).map(s => s.notice))];
    return <div className="personal-actions">
        <a className="text-action" href={words.registrarUrl} target="_blank" rel="noreferrer">{words.registrar} ↗</a>
        {record === undefined && <a className="text-action" href={words.portalUrl} target="_blank" rel="noreferrer">{words.portal} ↗</a>}
        {day && notices.map((url, i) => <a key={url} className="text-action" href={url} target="_blank" rel="noreferrer">
            {examTime(day)}{words.publicNotice}{notices.length > 1 && ' ' + (i + 1)} ↗
        </a>)}
    </div>;
}

export function ExamReviews({ rows }: { rows: Projection }) {
    return <>
        {rows.unavailable && <p role="status" className="fine">{words.unavailable}</p>}
        {rows.exams.map(exam => {
            const review = exam.review;
            return review && <div className="review-alert" role="alert" key={exam.id}>
                <b className="danger">待核对 · {words[review.reason]}</b><p>个人记录 · {label(exam)}</p>
                {review.options.map(option => <p key={option}>公开安排 · {option}</p>)}
                <p>{words.verify}</p>
            </div>;
        })}
    </>;
}

export function ExamAnnouncement({ term, record, individual = false }: { term: string; record: ExamRecord | null; individual?: boolean }) {
    const updated = term === words.noticeTerm;
    const [closed, setClosed] = useState(() => { try { return Boolean(localStorage.getItem(announcement)); } catch { return false; } });
    const [more, setMore] = useState(false);
    const full = !closed && updated && !individual;
    function fold() {
        setClosed(!closed);
        try { if (closed) localStorage.removeItem(announcement); else localStorage.setItem(announcement, '1'); } catch {}
    }
    return <aside className={`exam-advice${individual ? ' personal' : ''}`}>
        <Info size={18} aria-hidden />
        <div>
            {full && <><h3>{words.noticeTitle}</h3><p>{words.notice}{words.temporary}</p></>}
            <p>{individual ? words.personal : <><strong>{words.reference}</strong>{words.check}</>}</p>
            <Registrar record={record} />
            <div className="personal-actions">
                <button className="text-action" onClick={() => setMore(true)}>{updated ? words.changesGuide : words.checkGuide}<Chevron /></button>
                {updated && !individual && <button className="text-action" aria-expanded={full} onClick={fold}>{full ? '收起' : '展开公告'}</button>}
            </div>
        </div>
        {more && <Sheet title="怎样核对自己的考试？" className="personal-sheet exam-explanation" onClose={() => setMore(false)}>
            {updated && <>
                <h3>{words.noticeTitle}</h3><p>{words.notice}</p><p>{words.change}</p>
                <div className="local-tip"><p>{words.school}</p><p>{words.college}</p></div>
                <h3>班级参考从哪里来？</h3><p>{words.why}</p>
            </>}
            <h3>到教务系统逐场核对</h3><p>{words.path}</p><Registrar />
            <p>{words.official}</p>
        </Sheet>}
    </aside>;
}

export function ExamNotice({ courses, known, onAdd, personal, term, record, reference, showClass, onSwitch, onManage, upcoming, hidden, classId }: {
    courses: TeachingMeeting[]; known: Timeline; onAdd: () => void;
    personal: Personal; term: string; record: ExamRecord | null; reference: Exam[]; showClass: boolean; onSwitch: () => void; onManage: () => void;
    upcoming: Exam[]; hidden: number; classId: string | null;
}) {
    const { plan, rows } = personal;
    const imported = plan.exams;
    const mine = imported && !showClass;
    const mixed = mine && !imported.at && Boolean(classId);
    const count = upcoming.length;
    const manual = mixed ? upcoming.filter(e => rows.exams.some(x => x.id === e.id)).length : 0;
    const recorded = useMemo(() => [...known.exams, ...known.skippedExams ?? []], [known]);
    const extra = reference.filter(exam => !rows.matched.includes(exam.id));
    return <section className="exam-source">
        <div className="exam-scope">
            <div>
                <h2>{mixed ? words.examMixed : mine ? `我的考试 · ${count} 场待考` : `班级参考 · 显示 ${count} 场`}</h2>
                <small>{mine ? imported.at ? when(imported.at) + ' 导入' : mixed ? `${words.examManual} ${manual} 场 · ${words.examClass} ${count - manual} 场` : words.examManual : classId || '尚未选择班级'}
                    {hidden > 0 && ` · 另有 ${hidden} 场已隐藏`}{showClass && ' · 个人提醒不变'}</small>
            </div>
            <div className="personal-actions">
                {imported && reference.length > 0 && <button className="text-action" onClick={onSwitch}>{showClass ? '回到我的考试' : '查看班级参考'}</button>}
                {!showClass && <button className="text-action" onClick={onAdd}>{words.addExam}</button>}
                <button className="ib" onClick={onManage}>{imported ? '管理个人考表' : '导入个人考表'}</button>
            </div>
        </div>
        <ExamReviews rows={rows} />
        <ExamAnnouncement term={term} record={record} individual={Boolean(mine && imported.at)} />
        {!showClass && <RelatedExams courses={courses} exams={recorded} term={term} personal={personal} />}
        {imported?.at && extra.length > 0 && <details>
            <summary>班级考表里还有 {extra.length} 场</summary>
            {extra.map(exam => {
                const row = seatOf(exam);
                return <div className="kv" key={exam.id}><span className="v">{label(exam)}</span>
                    {row && (rows.exams.some(other => other.course.code === row.code) ? <small>{words.sameCourse}</small> : <AddSitting term={term} seat={row} personal={personal} />)}</div>;
            })}
        </details>}
    </section>;
}
