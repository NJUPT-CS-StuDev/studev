import { guide, help } from '@/world/config';
import './personal.css';
import { Info } from 'lucide-react';
import { schedule as words } from '../../../../design/strings.json';
import { useMemo, useState } from 'react';
import { AddSitting, RelatedExams } from './RelatedExams';
import type { Timeline } from '@/world/events';
import type { Exam, TeachingMeeting } from '@/world/facts';
import { academicData, type ExamRecord } from '@/world/data';
import { writtenPlace } from '@/world/exams';
import { ExamReviews } from './ExamReviews';
import { seatOf, when } from '@/world/plan';
import type { Personal } from './usePersonal';

const label = (e: Exam) => `${e.course.name} · ${e.date} ${e.start}–${e.end} · ${writtenPlace(e)}`;

export function Registrar() {
    return <a className="text-action" href={guide.registrar.url} target="_blank" rel="noreferrer">{guide.registrar.label} ↗</a>;
}

export function ExamAnnouncement({ term, individual = false }: { term: string; individual?: boolean }) {
    const body = individual ? undefined : guide.notices[term];
    const key = 'studev:exam-notice:' + term;
    const edition = [guide.title, ...body ?? []].join('\n');
    const [seen, setSeen] = useState(() => {
        try { return localStorage.getItem(key); } catch { return null; }
    });
    const full = seen !== edition && Boolean(body);
    function fold() {
        setSeen(full ? edition : null);
        try { if (full) localStorage.setItem(key, edition); else localStorage.removeItem(key); } catch {}
    }
    return <aside className="exam-advice" data-notice={Boolean(body)}>
        <Info size={18} aria-hidden />
        <div>
            {body && <h3><button className="linen-disclosure" aria-expanded={full} onClick={fold}>{guide.title}</button></h3>}
            {full && body?.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            <p>{individual ? guide.personal : guide.check}</p>
            <div className="personal-actions">
                <a className="text-action" href={guide.bulletin.url} target="_blank" rel="noreferrer">{guide.bulletin.label} ↗</a>
                <Registrar />
            </div>
        </div>
    </aside>;
}

export function ExamNotice({ courses, known, personal, term, record, reference, showClass, onSwitch, onManage, upcoming, hidden, classId }: {
    courses: TeachingMeeting[]; known: Timeline;
    personal: Personal; term: string; record: ExamRecord | null; reference: Exam[]; showClass: boolean; onSwitch: () => void; onManage: () => void;
    upcoming: Exam[]; hidden: number; classId: string | null;
}) {
    const { plan, rows } = personal;
    const imported = plan.exams;
    const mine = imported && !showClass;
    const mixed = mine && !imported.at && rows.retained.length > 0;
    const empty = !mine && !reference.length;
    const prompt = !empty ? null
        : !academicData(term).examsPublished ? [words.examUnpublished, help.examNoPublic].filter(Boolean).join('。')
        : !classId ? help.examStartLocal : record ? guide.missing : words.examCheckClass;
    const count = upcoming.length;
    const manual = mixed ? upcoming.filter(e => rows.exams.some(x => x.id === e.id)).length : 0;
    const recorded = useMemo(() => [...known.exams, ...known.skippedExams ?? []], [known]);
    const extra = reference.filter(exam => !rows.matched.includes(exam.id));
    return <section className="exam-source">
        <div className="exam-scope">
            <div>
                <h2>{mixed ? words.examMixed : mine || empty ? words.examMine : words.examClass}
                    {!empty && !mixed && (count > 0 || !hidden) && <> · {count ? `${count} 场待考` : words.examNoneAhead}</>}</h2>
                {(!empty || prompt || hidden || showClass) && <small>{empty ? prompt : (!mine ? classId : imported.at ? when(imported.at) + ' 导入' : mixed
                    ? !count ? words.examNoneAhead : `${words.examManual} ${manual} 场 · ${words.examClass} ${count - manual} 场` : words.examManual)}
                    {hidden > 0 && ` · 另有 ${hidden} 场已隐藏`}{showClass && ' · 个人提醒不变'}</small>}
            </div>
            <div className="personal-actions">
                {imported && reference.length > 0 && <button className="text-action" onClick={onSwitch}>{showClass ? '回到我的考试' : '查看班级参考'}</button>}
                <button className="ib" onClick={onManage}>{imported ? '管理个人考表' : '导入个人考表'}</button>
            </div>
        </div>
        {mine && <ExamReviews rows={rows} plan={plan} term={term} onChange={personal.save} />}
        <ExamAnnouncement key={term} term={term} individual={Boolean(mine && imported.at)} />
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
