import { schedule as words } from '../../../../design/strings.json';
import { useState } from 'react';
import type { Exam } from '@/world/facts';
import { seatOf, when, type Projection } from './model';
import type { Personal } from './usePersonal';

const announcement = `studev:exam-notice:${words.noticeTerm}`;
const label = (e: Exam) => `${e.course.name} · ${e.date} ${e.start}–${e.end} · ${e.campus ?? ''} ${e.location}`;

export function ExamReviews({ rows }: { rows: Projection }) {
    return <>
        {rows.checked && <p>公开考表最近核对于 {when(rows.checked)}</p>}
        {rows.exams.map(exam => {
            const review = exam.review;
            return review && <div className="personal-notice" role="alert" key={exam.id}>
                <b className="danger">待核对 · {words[review.reason]}</b><p>个人记录 · {label(exam)}</p>
                {review.options.map(option => <p key={option}>公开安排 · {option}</p>)}
                <p>{words.verify}</p>
            </div>;
        })}
    </>;
}

export function ExamNotice({ personal, term, reference, showClass, onSwitch, onManage }: {
    personal: Personal; term: string; reference: Exam[]; showClass: boolean; onSwitch: () => void; onManage: () => void;
}) {
    const { plan, rows } = personal;
    const [closed, setClosed] = useState(() => { try { return Boolean(localStorage.getItem(announcement)); } catch { return false; } });
    const imported = plan.exams;
    const extra = reference.filter(exam => !rows.matched.includes(exam.id));
    return <section className="exam-source">
        {!closed && term === words.noticeTerm && <div className="personal-notice">
            <b>{words.noticeTitle}</b>
            <p>{words.notice}</p>
            <div className="personal-actions"><a href={words.noticeUrl} target="_blank" rel="noreferrer">查看学校通知 ↗</a>
                <button className="text-action" onClick={() => { setClosed(true); try { localStorage.setItem(announcement, '1'); } catch {} }}>我知道了</button></div>
        </div>}
        <div className="personal-actions">
            <b>{imported && !showClass ? '我的考试' : '班级参考'}</b>
            {imported && reference.length > 0 && <button className="ib" onClick={onSwitch}>{showClass ? '查看我的考试' : '查看班级参考'}</button>}
            <button className="text-action" onClick={onManage}>{imported ? '管理个人考表' : '导入个人考表'}</button>
        </div>
        <p>{imported ? `个人考表于 ${when(imported.at)} 导入，${rows.matched.length} 场与公开表吻合。切换视图不改变提醒。` : words.reference}</p>
        <p>{words.official}</p>
        <ExamReviews rows={rows} />
        {imported && extra.length > 0 && <details>
            <summary>班级另有 {extra.length} 场未列入个人考表</summary>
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
