import './personal.css';
import { Info } from 'lucide-react';
import { schedule as words } from '../../../../design/strings.json';
import { useMemo, useState } from 'react';
import { AddSitting, RelatedExams } from './RelatedExams';
import type { Timeline } from '@/world/events';
import type { Exam, TeachingMeeting } from '@/world/facts';
import { examsPublished, type ExamRecord } from '@/world/data';
import { writtenPlace } from '@/world/exams';
import { ExamReviews } from './ExamReviews';
import { seatOf, when } from '@/world/plan';
import type { Personal } from './usePersonal';

const announcement = `studev:exam-notice:${words.noticeTerm}`;
const label = (e: Exam) => `${e.course.name} · ${e.date} ${e.start}–${e.end} · ${writtenPlace(e)}`;

function RegistrarLink() {
    return <a className="text-action" href={words.registrarUrl} target="_blank" rel="noreferrer">{words.registrar} ↗</a>;
}

export function Registrar() {
    return <div className="personal-actions">
        <RegistrarLink />
        <a className="text-action" href={words.portalUrl} target="_blank" rel="noreferrer">{words.portal} ↗</a>
    </div>;
}

export function ExamAnnouncement({ term, individual = false }: { term: string; individual?: boolean }) {
    const updated = term === words.noticeTerm;
    const [closed, setClosed] = useState(() => { try { return Boolean(localStorage.getItem(announcement)); } catch { return false; } });
    const full = !closed && updated && !individual;
    function fold() {
        setClosed(!closed);
        try { if (closed) localStorage.removeItem(announcement); else localStorage.setItem(announcement, '1'); } catch {}
    }
    return <aside className={`exam-advice${individual ? ' personal' : ''}`}>
        <Info size={18} aria-hidden />
        <div>
            {!individual && <h3>{words.noticeTitle}</h3>}
            {full && <p>{words.notice}</p>}
            <p>{individual ? words.personal : words.check}</p>
            <div className="personal-actions">
                <a className="text-action" href={words.noticeUrl} target="_blank" rel="noreferrer">{words.noticeLink} ↗</a>
                <RegistrarLink />
                {updated && !individual && <button className="text-action" aria-expanded={full} onClick={fold}>{full ? '收起' : '展开公告'}</button>}
            </div>
        </div>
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
    const mixed = mine && !imported.at && rows.retained.length > 0;
    const prompt = mine || reference.length ? null
        : !examsPublished ? words.examNoPublic : !classId ? words.examStartLocal
        : record ? words.examNoReference : words.examCheckClass;
    const count = upcoming.length;
    const manual = mixed ? upcoming.filter(e => rows.exams.some(x => x.id === e.id)).length : 0;
    const recorded = useMemo(() => [...known.exams, ...known.skippedExams ?? []], [known]);
    const extra = reference.filter(exam => !rows.matched.includes(exam.id));
    return <section className="exam-source">
        <div className="exam-scope">
            <div>
                <h2>{mixed ? words.examMixed : mine || prompt ? words.examMine : words.examClass}
                    {!prompt && !mixed && (count > 0 || !hidden) && <> · {count ? `${count} 场待考` : words.examNoneAhead}</>}</h2>
                <small>{prompt ?? (!mine ? classId : imported.at ? when(imported.at) + ' 导入' : mixed
                    ? !count ? words.examNoneAhead : `${words.examManual} ${manual} 场 · ${words.examClass} ${count - manual} 场` : words.examManual)}
                    {hidden > 0 && ` · 另有 ${hidden} 场已隐藏`}{showClass && ' · 个人提醒不变'}</small>
            </div>
            <div className="personal-actions">
                {imported && reference.length > 0 && <button className="text-action" onClick={onSwitch}>{showClass ? '回到我的考试' : '查看班级参考'}</button>}
                {!showClass && <button className="text-action" onClick={onAdd}>{words.addExam}</button>}
                <button className="ib" onClick={onManage}>{imported ? '管理个人考表' : '导入个人考表'}</button>
            </div>
        </div>
        {mine && <ExamReviews rows={rows} plan={plan} term={term} onChange={personal.save} />}
        <ExamAnnouncement term={term} individual={Boolean(mine && imported.at)} />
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
