import { schedule as words } from '../../../../design/strings.json';
import { useEffect, useMemo, useState } from 'react';
import { layers as layerWords } from '../../../../design/strings.json';
import { dueOn, eventsOn, examDays, lastLesson, planRuns, runDates, runGone, runTally, toggleRun, type CampusEvent, type RunPlan, type Timeline } from '@/world/events';
import { updateRun, writePreferences } from '@/world/preferences';
import { usePreferences } from '@/app/usePreferences';
import type { CalendarTerm, ExamRecord } from '@/world/data';
import type { Exam, Practice } from '@/world/facts';
import { examAgenda, examPlace, examVisit, examWarning, wasChanged, weeksText } from '@/world/exams';
import { practiceName, practiceProgress } from '@/world/practice';
import { PracticeSheet } from '../PracticeSheet';
import { ExamHistory } from '../ExamHistory';
import { courseName, courseShort } from '@/world/names';
import { termGrid, type TermDay } from '@/world/teaching';
import { dateLabel, daysBetween, WEEKDAYS, weekdayOf, type Moment } from '@/world/time';
import { Chevron } from '@/ui/Icons';
import { TextAction } from '@/ui/Controls';

type TermMode = 'course' | 'other' | 'run';

const lead = (days: number) => days === 0 ? '今天' : days === 1 ? '明天' : `${days} 天后`;
const dayHead = (date: string) => `${dateLabel(date)} ${WEEKDAYS[weekdayOf(date)]}`;
type Span = { name: string; start: string; end: string };

/** A term of the year by its number, as the school calendar names it. */
const termLabel = (number: number) => `第${'一二三'[number - 1]}学期`;

/** Small marks for the three kinds of thing ahead, drawn like the site's other line icons. */
const ICONS = {
    exam: <svg viewBox="0 0 24 24"><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></svg>,
    calendar: <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></svg>,
    practice: <svg viewBox="0 0 24 24"><path d="M6 21V4M6 4h10l-2 4 2 4H6" /></svg>,
};

function RunPanel({ plan, line, now }: { plan: RunPlan; line: Timeline; now: Moment }) {
    const { rule, adjust } = plan;
    const tally = runTally(plan, now);
    return (
        <div className="runpanel">
            <div className="runhead"><b>{tally.count}</b><span>/ {rule.required} 次</span></div>
            <div className="meta">已跑 {tally.done}{adjust ? ` · 奖惩 ${adjust > 0 ? '+' : ''}${adjust}` : ''} · 排上 {tally.planned} · {tally.need ? `还差 ${tally.need}` : '够了'}{tally.nextBonus ? ` · 跑到 ${tally.nextBonus[0]} 次加 ${tally.nextBonus[1]} 分` : ''}</div>
            <p className="meta">排上的日子过了就算跑过；哪天没跑，点一下去掉。</p>
            <div className="btns"><button className="btn go" disabled={!tally.need && !tally.planned} onClick={() => updateRun(line.term.term, plan.rule, { days: planRuns(plan, line, now) })}>自动排好剩下的</button></div>
            <div className="kv"><span className="v">奖惩次数<small>对照南邮小程序的奖惩记录</small></span><span className="stepper"><button className="ib" aria-label="减一次" onClick={() => updateRun(line.term.term, plan.rule, { adjust: adjust - 1 })}>−</button>{adjust > 0 ? `+${adjust}` : adjust}<button className="ib" aria-label="加一次" onClick={() => updateRun(line.term.term, plan.rule, { adjust: adjust + 1 })}>+</button></span></div>
        </div>
    );
}

export function TermView({ terms, examScope, display, line, now, isMe, record, recordFailed, onRecordRetry, practice, examPage, mode, onMode, onExams, onPick, onOpen, onExamChoices }: {
    examScope?: string; display: Timeline; line: Timeline; now: Moment; isMe: boolean; record: ExamRecord | null; practice: Practice[]; examPage: boolean; mode: TermMode;
    terms: CalendarTerm[];
    recordFailed: boolean; onRecordRetry: () => void;
    onMode: (mode: TermMode) => void; onExams: () => void; onPick: (date: string) => void; onOpen: (event: CampusEvent) => void;
    /** Takes exams away from one's own line (false) or brings them back (true). */
    onExamChoices: (choices: Record<string, boolean>) => void;
}) {
    const { prefs } = usePreferences();
    const visit = examScope ? prefs.examVisits?.[examScope] : undefined;
    const { last: latestVersion, fresh } = examVisit(record, visit);
    useEffect(() => {
        if (!examScope || !latestVersion || (visit && (!examPage || visit.opened === latestVersion))) return;
        const mark = () => {
            if (document.visibilityState !== 'visible') return;
            writePreferences(current => {
                const prior = current.examVisits?.[examScope];
                const next = { ...prior, baseline: prior?.baseline ?? latestVersion, ...(examPage ? { opened: latestVersion } : {}) };
                return { ...current, examVisits: { ...current.examVisits, [examScope]: next } };
            });
        };
        mark();
        document.addEventListener('visibilitychange', mark);
        return () => document.removeEventListener('visibilitychange', mark);
    }, [examScope, latestVersion, examPage, visit]);
    const plan = isMe ? line.run : null;
    const { upcoming, ended: taken } = examAgenda(line.exams, now);
    const ahead = examDays(upcoming, now.date);
    const hasExams = line.exams.length > 0 || (record?.history.length ?? 0) > 0 || recordFailed;
    const calendar = terms.find(term => term.start === line.term.weeks[0]?.start);
    // The school calendar covers the year: the break after this term, and the term after it, can be seen already.
    const ordered = [...terms].sort((left, right) => left.start.localeCompare(right.start));
    const termAt = calendar ? ordered.indexOf(calendar) : -1;
    // The term after this one, for the break's "开学"; the other term of this academic year, for its own tab.
    const nextTerm = termAt >= 0 ? ordered[termAt + 1] ?? null : null;
    const otherTerm = calendar ? (calendar.number === 1 ? (nextTerm?.number === 2 ? nextTerm : null) : (ordered[termAt - 1]?.number === 1 ? ordered[termAt - 1]! : null)) : null;
    const otherDays = otherTerm ? daysBetween(now.date, otherTerm.start) : 0;
    const showing: TermMode = mode === 'run' && plan ? 'run' : mode === 'other' && otherTerm ? 'other' : 'course';
    const phase = (item: Span) => item.end < now.date ? '已过' : item.start <= now.date ? '进行中' : lead(daysBetween(now.date, item.start));
    const runnable = useMemo(() => new Set(plan ? runDates(plan.rule, line.holidays) : []), [plan, line.holidays]);
    const selected = showing === 'other' ? otherTerm : calendar;
    const following = selected ? ordered[ordered.indexOf(selected) + 1] : undefined;
    const matrix = useMemo(() => examPage ? null : termGrid(line.term, selected ?? undefined, following, showing === 'run'),
        [examPage, line.term, selected, following, showing]);
    const last = useMemo(() => examPage || showing !== 'course' ? null : lastLesson(display), [display, examPage, showing]);
    const courses = new Set(line.exams.map(exam => exam.course.code ?? exam.course.name)).size;
    const [openPractice, setOpenPractice] = useState<Practice | null>(null);
    const nowWeek = line.term.weeks.find(week => week.start <= now.date && now.date <= week.end)?.week ?? null;
    const offGrid = [...new Map(practice.filter(item => item.weeks.length > 0).map(item => [`${item.name}|${item.weeks.join()}`, item])).values()].sort((left, right) => left.weeks[0]! - right.weeks[0]! || left.name.localeCompare(right.name));
    const when = (item: { start: string; end: string }) => item.start === item.end ? dayHead(item.start) : `${dateLabel(item.start)} – ${dateLabel(item.end)}`;
    // The whole term's calendar: what is still to come leads, and what has passed (运动会, 校庆) folds beneath it.
    const calendarItems = [
        ...(calendar?.holidays ?? []).map(item => ({ ...item, text: when(item) })),
        ...(calendar?.events ?? []).map(item => ({ ...item, text: `${when(item)} · 按惯例全天停课` })),
        ...(calendar?.break ? [{ ...calendar.break, text: when(calendar.break) }] : []),
    ].sort((left, right) => left.start.localeCompare(right.start));
    const calendarAhead = calendarItems.filter(item => item.end >= now.date);
    const calendarPast = calendarItems.filter(item => item.end < now.date);
    const eventOf = (exam: Exam) => eventsOn(line, exam.date).find(item => item.exam?.id === exam.id);
    // What one has taken away stays listed, greyed; exams of courses not on one's timetable can be taken away at once.
    const skipped = useMemo(() => [...(line.skippedExams ?? [])].sort((left, right) => left.date.localeCompare(right.date) || left.start.localeCompare(right.start)), [line.skippedExams]);
    const examRow = (exam: Exam, lead: string) => (
        <button key={exam.id} className="xrow" onClick={() => { const event = eventOf(exam); if (event) onOpen(event); }}>
            <span className="cd">{lead}</span>
            <span className="m">{examWarning(exam) + courseName(exam.course.name)}{wasChanged(record, exam) && <span className="xk changed">有调整</span>}<small>{lead === exam.start ? `到 ${exam.end}` : `${exam.start}–${exam.end}`} · {examPlace(exam)}</small></span>
            <Chevron />
        </button>
    );
    const present = new Set<string>();
    const cell = ({ date, part }: TermDay) => {
        if (part === 'out') return <span key={date} className="dc out" aria-hidden />;
        const label = date.slice(8) === '01' ? `${Number(date.slice(5, 7))}月` : String(Number(date.slice(8)));
        const today = date === now.date ? 'today' : '';
        if (today) present.add('today');
        const past = date < now.date;
        if (showing === 'run' && plan) {
            if (!runnable.has(date)) return <span key={date} className={`dc none ${today}`}>{label}</span>;
            const planned = plan.days.includes(date);
            const state = planned ? (runGone(plan.rule, date, now) ? 'rdone' : 'rplan') : past ? 'rgone' : 'ropen';
            present.add(state);
            return <button key={date} className={`dc ${state} ${today}`} aria-label={`${dateLabel(date)} ${state === 'rdone' ? '已跑，点一下去掉' : state === 'rplan' ? '排上了，点一下去掉' : '点一下排上'}`} onClick={() => updateRun(line.term.term, plan.rule, { days: toggleRun(plan.days, date) })}>{label}</button>;
        }
        const other = showing === 'other';
        const detail = part === 'opening' ? following : selected;
        const covers = (span: Span) => span.start <= date && date <= span.end;
        const holiday = detail?.holidays.find(covers)?.name ?? (!other ? line.holidays.get(date) : undefined);
        const campusEvent = detail?.events.find(covers)?.name;
        const events = other ? [] : eventsOn(display, date);
        const exams = events.filter(event => event.kind === 'exam');
        const planned = events.length > 0 || !other && dueOn(display, date).length > 0;
        const kind = exams.length ? 'exam' : holiday ? 'hol' : planned ? 'has' : campusEvent ? 'event' : '';
        if (kind) present.add(kind);
        const note = [part === 'break' ? selected?.break?.name : date === matrix?.opening ? '开学' : '', holiday, campusEvent,
            exams.length ? '有考试' : planned ? '有安排' : ''].filter(Boolean).join(' · ');
        const props = {
            className: ['dc', part === 'term' ? '' : part, other && 'calendar', kind, today].filter(Boolean).join(' '),
            title: note || undefined, 'aria-label': [dateLabel(date), note].filter(Boolean).join(' '), 'data-date': date,
        };
        if (other || (part !== 'term' && !planned)) return <time key={date} dateTime={date} {...props}>{label}</time>;
        return <button key={date} {...props} onClick={() => exams.length === 1 ? onOpen(exams[0]!) : onPick(date)}>{label}</button>;
    };
    const rows = matrix?.rows.flatMap(week => {
        const current = week.days.some(d => d.part === 'term' && d.date === now.date);
        const out = [
            <div key={week.days[0]!.date + '-week'} className={['wn', week.number < 0 && 'season', current && 'cur'].filter(Boolean).join(' ')}>{week.label}</div>,
            ...week.days.map(cell),
        ];
        if (last && week.number < line.term.weeks.length && week.days.some(d => d.date === last)) {
            out.push(<div key="end" className="phase">课程结束 · {dayHead(last)}</div>);
        }
        return out;
    });
    const LEGEND: [string, string, string][] = showing === 'run'
        ? [['rdone', 'k-done', '已跑'], ['rplan', 'k-plan', '排上'], ['ropen', 'k-open', '可跑，点一下排上'], ['today', 'k-today', '今天']]
        : [['has', 'k-has', layerWords.planned], ['exam', 'k-exam', '考试'], ['hol', 'k-hol', '不上课'], ['event', 'k-event', '校历活动'], ['today', 'k-today', '今天']];
    const legend = LEGEND.filter(([state]) => present.has(state));
    const grid = (
        <div>
            <div className="term">
                <div />
                {WEEKDAYS.slice(1).map(name => <div key={name} className="th">{name.slice(1)}</div>)}
                {rows}
            </div>
            {selected?.break && matrix && matrix.duration > 0 && <div className="term-break">
                <b>{selected.break.name}</b><span>{dateLabel(selected.break.start)} – {dateLabel(selected.break.end)} · {matrix.duration} 天</span>
                {matrix.opening && <span>{dateLabel(matrix.opening)}开学</span>}
            </div>}
            {legend.length > 0 && <div className="legend">{legend.map(([state, swatch, text]) => <span key={state}><i className={swatch}>{state === 'hol' ? '休' : ''}</i>{text}</span>)}</div>}
        </div>
    );
    // The year's two terms, in the calendar's order, this one marked; 早锻炼 is a switch on this term's grid, not a page.
    const yearTabs = [calendar, otherTerm].filter((item): item is CalendarTerm => Boolean(item)).sort((left, right) => left.number - right.number);
    const tabs = <div className="termbar">
        {yearTabs.length > 1 && <div className="choice termmode" role="tablist">{yearTabs.map(item => { const key: TermMode = item === calendar ? 'course' : 'other'; const on = key === 'other' ? showing === 'other' : showing !== 'other'; return (
            <button key={item.start} role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => onMode(key)}>{termLabel(item.number)}{item === calendar && <small className="termnow">本学期</small>}</button>
        ); })}</div>}
        {plan && showing !== 'other' && <button className={`runtoggle ${showing === 'run' ? 'on' : ''}`} aria-pressed={showing === 'run'} onClick={() => onMode(showing === 'run' ? 'course' : 'run')}>{showing === 'run' ? '完成' : '排早锻炼'}</button>}
    </div>;

    if (!examPage && showing === 'other') {
        const items = otherTerm ? [...otherTerm.holidays, ...otherTerm.events].sort((left, right) => left.start.localeCompare(right.start)) : [];
        return (
            <>
                {tabs}
                {otherTerm ? <div className="termg">
                    {grid}
                    <div>
                        <section className="tcard holiday">
                            <span className="tcard-head"><i className="tcard-icon" aria-hidden="true">{ICONS.calendar}</i><b>{line.term.year}–{line.term.year + 1} 学年{termLabel(otherTerm.number)}</b><span className="tcard-meta">{otherDays > 0 ? `${otherDays} 天后开学` : otherTerm.end < now.date ? '已结束' : ''}</span></span>
                            <span className="tcard-lead"><b>{dateLabel(otherTerm.start)} – {dateLabel(otherTerm.end)}</b><span className="tcard-pill">{otherTerm.weeks} 周</span></span>
                            {items.map(item => <span key={item.name + item.start} className="tcard-row"><span className={`tcard-pill ${otherTerm.events.includes(item) ? 'event' : ''}`}>{phase(item)}</span><span className="grow">{item.name}<small>{when(item)}</small></span></span>)}
                            {otherTerm.break && <span className="tcard-row"><span className="tcard-pill">{phase(otherTerm.break)}</span><span className="grow">{otherTerm.break.name}<small>{dateLabel(otherTerm.break.start)} – {dateLabel(otherTerm.break.end)} · {daysBetween(otherTerm.break.start, otherTerm.break.end) + 1} 天</small></span></span>}
                        </section>
                        {otherDays > 0 && <p className="term-note">这个学期的课表公布后，课程和考试会出现在这里。</p>}
                    </div>
                </div> : null}
            </>
        );
    }
    if (examPage) return (
        <>
            <div className="xlist">
                {/* The first thing to know: how soon, and what. */}
                {ahead[0] && <div className="xhead"><b>{lead(ahead[0].days)}考试</b><span>{ahead[0].exams.map(exam => examWarning(exam) + courseShort(exam.course.name)).join('、')}</span></div>}
                {ahead.map((day, at) => <section key={day.date} className="xgroup">
                    <div className={`xdate ${at === 0 ? 'next' : ''}`}><small>{Number(day.date.slice(5, 7))}月</small><b>{Number(day.date.slice(8))}</b><small>{WEEKDAYS[weekdayOf(day.date)]}</small></div>
                    <div className="xitems">{day.exams.map(exam => (
                        <button key={exam.id} className="xitem" onClick={() => { const event = eventOf(exam); if (event) onOpen(event); }}>
                            <span className="m"><b>{examWarning(exam) + courseName(exam.course.name)}</b>{wasChanged(record, exam) && <span className="xk changed">改过</span>}<small>{exam.start}–{exam.end} · {examPlace(exam)}</small></span>
                            <Chevron />
                        </button>
                    ))}</div>
                </section>)}
                <p className="exam-disclaimer">{words.official}</p>
                {taken.length > 0 && <details className="xhist"><summary><span>{words.examEnded}</span><span className="xcount">{taken.length} 场<Chevron /></span></summary>{taken.map(exam => examRow(exam, dateLabel(exam.date)))}</details>}
                {/* Taken away: out of the way, folded at the bottom, each one a tap from coming back. */}
                {skipped.length > 0 && <details className="xhist xskipped">
                    <summary><span>已隐藏<small>不提醒</small></span><span className="xcount">{skipped.length} 场<Chevron /></span></summary>
                    <div className="xtidy"><button onClick={() => onExamChoices(Object.fromEntries(skipped.map(exam => [exam.id, true])))}>全部恢复</button></div>
                    {skipped.map(exam => <div key={exam.id} className="xrow off">
                        <span className="cd">{dateLabel(exam.date)}</span>
                        <span className="m">{examWarning(exam) + courseName(exam.course.name)}<small>{exam.start}–{exam.end} · {examPlace(exam)}</small></span>
                        <button className="ib" onClick={() => onExamChoices({ [exam.id]: true })}>恢复</button>
                    </div>)}
                </details>}
                {record && <ExamHistory record={record} />}
                {recordFailed && <div className="xtrust"><p>更新记录暂时无法加载</p><TextAction onClick={onRecordRetry}>重试</TextAction></div>}
            </div>
        </>
    );
    return (
        <>
            {tabs}
            <div className={`termg ${showing === 'run' ? 'running' : ''}`}>
                {grid}
                <div>
                    {showing === 'run' && plan && <RunPanel plan={plan} line={line} now={now} />}
                    {showing === 'course' && <>
                        {plan && (() => { const tally = runTally(plan, now); return (
                            <button className="runc" onClick={() => onMode('run')}>
                                <b>早锻炼 {tally.count} / {plan.rule.required} 次</b>
                                <div className="bar"><i style={{ width: `${Math.min(100, tally.count / plan.rule.required * 100)}%` }} /></div>
                                已跑 {tally.done}，排上 {tally.planned}，{tally.need ? `还差 ${tally.need} 次` : '够了'}
                            </button>
                        ); })()}
                        {/* Three kinds of thing ahead, each in the colour the grid gives it: exams, the school calendar, practice. */}
                        {hasExams && <button className="tcard exam" onClick={onExams}>
                            <span className="tcard-head"><i className="tcard-icon" aria-hidden="true">{ICONS.exam}</i><b>考试</b><span className="tcard-meta">{courses ? `${courses} 门` : '更新记录'}{fresh && <i className="dot" aria-label="有新变动" />}<Chevron /></span></span>
                            {ahead[0] ? <>
                                <span className="tcard-lead"><b>{dayHead(ahead[0].date)}</b><span className="tcard-pill">{lead(ahead[0].days)}</span></span>
                                {ahead[0].exams.map(exam => <span key={exam.id} className="tcard-row"><span>{examWarning(exam) + courseName(exam.course.name)}</span><small>{exam.start} · {examPlace(exam)}</small></span>)}
                            </> : <span className="tcard-row"><span className="faint">查看考试安排</span></span>}
                        </button>}
                        {offGrid.length > 0 && <section className="tcard practice">
                            <span className="tcard-head"><i className="tcard-icon" aria-hidden="true">{ICONS.practice}</i><b>实践课程</b><span className="tcard-meta">不占课表格子</span></span>
                            {offGrid.map(item => { const progress = practiceProgress(item.weeks, nowWeek); return (
                                <button key={`${item.name}|${item.weeks.join()}`} className="tcard-row tcard-link" onClick={() => setOpenPractice(item)}>
                                    <span className="grow">{practiceName(item)}<small className={`progress ${progress.state}`}>{progress.text}</small></span><small>{weeksText(item.weeks)}</small><Chevron />
                                </button>
                            ); })}
                        </section>}
                        {calendarItems.length > 0 && <section className="tcard holiday">
                            <span className="tcard-head"><i className="tcard-icon" aria-hidden="true">{ICONS.calendar}</i><b>校历</b></span>
                            {calendarAhead.map(item => <span key={item.name + item.start} className="tcard-row"><span className="tcard-pill">{item.start <= now.date ? '进行中' : lead(daysBetween(now.date, item.start))}</span><span className="grow">{item.name}<small>{item.text}</small></span></span>)}
                            {calendarPast.length > 0 && <details className="tcard-past">
                                <summary><span>已过</span><span className="xcount">{calendarPast.length} 项<Chevron /></span></summary>
                                {calendarPast.map(item => <span key={item.name + item.start} className="tcard-row past"><span className="tcard-pill">已过</span><span className="grow">{item.name}<small>{item.text}</small></span></span>)}
                            </details>}
                        </section>}
                    </>}
                </div>
            </div>
            {openPractice && <PracticeSheet practice={openPractice} term={line.term} week={nowWeek} onClose={() => setOpenPractice(null)} />}
        </>
    );
}
