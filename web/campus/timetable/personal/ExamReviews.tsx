import { requestConfirmation } from '@hicancan/linen-ui';
import { guide, help } from '@/world/config';
import { useState } from 'react';
import { schedule as words } from '../../../../design/strings.json';
import { examTime, writtenPlace } from '@/world/exams';
import type { Exam, ExamPlaceTime, ExamTime } from '@/world/facts';
import { effective, seats, when, type Plan, type Projection } from '@/world/plan';
import { attend, review } from './reader';

const time = (slot: ExamTime) => `${examTime(slot.date)} ${slot.start}–${slot.end}`;
const label = (slot: ExamPlaceTime) => `${time(slot)} · ${writtenPlace(slot)}`;
const placeTime = ({ date, start, end, campus, location }: ExamPlaceTime) => ({ date, start, end, campus, location });

export function ExamReviews({ term, plan, rows, onChange, onBusy }: {
    term: string; plan: Plan; rows: Projection; onChange: (next: Plan) => void; onBusy?: (busy: boolean) => void;
}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const personal = seats(plan);
    const checked = personal.flatMap((item, i) => item.confirmation && rows.exams[i] ? [{ item, exam: rows.exams[i], choice: item.confirmation }] : []);
    const apply = async (next: () => Promise<Plan>) => {
        if (busy) return;
        setError(''); setBusy(true); onBusy?.(true);
        try { onChange(await next()); }
        catch (e) { setError(e instanceof Error ? e.message : '未能保存，请再试一次。'); }
        finally { setBusy(false); onBusy?.(false); }
    };
    const decide = async (exam: Exam, slot: ExamPlaceTime, undo = false) => {
        if (busy || !await requestConfirmation({
            title: undo ? words.reviewUndoAsk : words.reviewApply,
            detail: exam.course.name + '\n' + label(slot),
            accept: undo ? words.reviewUndo : '确认安排', cancel: '取消',
        })) return;
        return apply(() => review(term, plan, exam, undo ? undefined : placeTime(slot)));
    };
    return <>
        {rows.unavailable && <p role="status" className="fine">{words.unavailable}</p>}
        {error && <p role="alert" className="danger">{error}</p>}
        {rows.exams.map((exam, i) => {
            const answer = (yes: boolean) => apply(() => attend(plan, [exam], { [exam.id]: yes }));
            const check = exam.review ?? exam.revisit;
            if (!check || !personal[i]) return null;
            const current = effective(personal[i]);
            const { sameRoom, sessions, count } = check;
            const note = sessions.length > 1 ? help.reviewMany : guide.review;
            return <section className="exam-review" key={exam.id}>
                <h3>{exam.course.name}</h3>
                {exam.skipped && <p>{words.reviewSkipped}</p>}
                <p className="review-reason">{words[check.reason]}</p>
                <dl>
                    <dt>{words.reviewCurrent}</dt><dd>{label(current)}</dd>
                    {sameRoom && <><dt>{words.reviewProposed}</dt><dd><strong>{label(sameRoom)}</strong></dd></>}
                </dl>
                {note && <p className="fine">{note}</p>}
                <a className="text-action" href={guide.registrar.url} target="_blank" rel="noreferrer">{guide.registrar.label} ↗</a>
                <div className="personal-actions">
                    {exam.skipped ? <>
                        <button className="ib" disabled={busy} onClick={() => answer(true)}>{words.reviewRestore}</button>
                        <button className="ib" disabled={busy} onClick={() => answer(false)}>{words.reviewDecline}</button>
                    </> : <>
                        {sameRoom && <button className="ib primary" disabled={busy} onClick={() => decide(exam, sameRoom)}>{words.reviewChoose}</button>}
                        <button className="ib" disabled={busy} onClick={() => decide(exam, current)}>{words.reviewKeep}</button>
                    </>}
                </div>
                {count > 0 && (!sameRoom || count > 1) && <details className="review-choices">
                    <summary>{words.reviewOptions} · {sessions.length} 个时段，{count} 个考场</summary>
                    {!exam.skipped && help.reviewPick && <p className="fine">{help.reviewPick}</p>}
                    {sessions.map(({ date, start, end, sites }) => <div key={date + start + end}>
                        <b>{time({ date, start, end })}</b>
                        {sites.map(({ campus, rooms }) => <details key={campus} open={sites.length === 1 && rooms.length <= 8}>
                            <summary>{campus} · {rooms.length} 个考场</summary>
                            <div className="room-options">{rooms.map(location => {
                                if (exam.skipped) return <span key={location}>{location}</span>;
                                const slot = { date, start, end, campus, location };
                                return <button className="ib" disabled={busy} aria-label={label(slot)} onClick={() => decide(exam, slot)} key={location}>{location}</button>;
                            })}</div>
                        </details>)}
                    </div>)}
                </details>}
            </section>;
        })}
        {checked.length > 0 && <details className="review-saved">
            <summary>{words.reviewSaved} · {checked.length} 场</summary>
            {checked.map(({ exam, item, choice }) => <div key={exam.id} className="import-row">
                <b>{item.name}</b>
                <p>{label(choice.slot)}</p>
                <small>{when(choice.at)} 核对{(exam.review || exam.revisit) && ' · 安排有变'}</small>
                <button className="text-action" disabled={busy} onClick={() => decide(exam, item, true)}>{words.reviewUndo}</button>
            </div>)}
        </details>}
    </>;
}
