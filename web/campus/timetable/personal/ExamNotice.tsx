import './personal.css';
import { Info } from 'lucide-react';
import { Chevron } from '@/ui/Icons';
import { Sheet } from '@/ui/Sheet';
import { schedule as words } from '../../../../design/strings.json';
import { useState } from 'react';
import type { Exam } from '@/world/facts';
import { seatOf, when, type Projection } from './model';
import type { Personal } from './usePersonal';

const announcement = `studev:exam-notice:${words.noticeTerm}`;
const label = (e: Exam) => `${e.course.name} · ${e.date} ${e.start}–${e.end} · ${e.campus ?? ''} ${e.location}`;

export function Registrar() {
    return <div className="personal-actions">
        <a className="text-action" href={words.registrarUrl} target="_blank" rel="noreferrer">{words.registrar} ↗</a>
        <a className="text-action" href={words.portalUrl} target="_blank" rel="noreferrer">{words.portal} ↗</a>
    </div>;
}

export function ExamReviews({ rows }: { rows: Projection }) {
    return <>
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

export function ExamAnnouncement({ term, individual = false }: { term: string; individual?: boolean }) {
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
            <Registrar />
            <div className="personal-actions">
                <button className="text-action" onClick={() => setMore(true)}>{updated ? '具体改了什么？怎么核对？' : '怎样核对个人考试？'}<Chevron /></button>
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
            {updated && <a className="text-action" href={words.noticeUrl} target="_blank" rel="noreferrer">查看 12 月 14 日教务处通知 ↗</a>}
        </Sheet>}
    </aside>;
}

export function ExamNotice({ personal, term, reference, showClass, onSwitch, onManage, count, hidden, classId }: {
    personal: Personal; term: string; reference: Exam[]; showClass: boolean; onSwitch: () => void; onManage: () => void;
    count: number; hidden: number; classId: string | null;
}) {
    const { plan, rows } = personal;
    const imported = plan.exams;
    const mine = imported && !showClass;
    const extra = reference.filter(exam => !rows.matched.includes(exam.id));
    return <section className="exam-source">
        <div className="exam-scope">
            <div>
                <h2>{mine ? `我的考试 · ${count} 场待考` : `班级参考 · 显示 ${count} 场`}</h2>
                <small>{mine ? `${when(imported.at)} 导入` : classId || '尚未选择班级'}
                    {hidden > 0 && ` · 另有 ${hidden} 场已隐藏`}{showClass && ' · 个人提醒不变'}</small>
            </div>
            <div className="personal-actions">
                {imported && reference.length > 0 && <button className="text-action" onClick={onSwitch}>{showClass ? '回到我的考试' : '查看班级参考'}</button>}
                <button className="ib" onClick={onManage}>{imported ? '管理个人考表' : '导入个人考表'}</button>
            </div>
        </div>
        <ExamReviews rows={rows} />
        <ExamAnnouncement term={term} individual={Boolean(mine)} />
        {imported && extra.length > 0 && <details>
            <summary>班级考表里还有 {extra.length} 场</summary>
            {extra.map(exam => {
                const row = seatOf(exam);
                return <div className="kv" key={exam.id}><span className="v">{label(exam)}</span>
                    {row && (rows.exams.some(other => other.course.code === row.code) ? <small>{words.sameCourse}</small> : <button className="ib" onClick={() => {
                        if (window.confirm(`已在教务系统确认参加？\n${label(exam)}`)) personal.save({ ...plan, exams: { ...imported, added: [...(imported.added ?? []), row] } });
                    }}>加入</button>)}</div>;
            })}
        </details>}
    </section>;
}
