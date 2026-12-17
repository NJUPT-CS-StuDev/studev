import { useEffect, useState } from 'react';
import { BriefLabel, fitBands } from '@hicancan/linen-ui';
import { clusters, dueOn, eventsOn, examDays, layers, nextEvent, type CampusEvent, type EventKind, type Timeline } from '@/world/events';
import { TASK_NOT_SAVED, type Task } from '@/world/tasks';
import { TaskRow } from './TaskRow';
import type { ExamRecord } from '@/world/data';
import { examAgenda, wasChanged } from '@/world/exams';
import { buildingOf, courseName, roomLabel, unplaced } from '@/world/names';
import { addDays, daysBetween, dateLabel, durationText, hm, minutesOf, momentText, startOfWeek, WEEKDAYS, type Moment } from '@/world/time';
import { walkTo, type WalkEstimate } from '@/world/walk';
import { routeDuration } from '@/world/routes';
import { Chevron } from '@/ui/Icons';
import { courseToneStyle, eventTone, timelineTones } from '@/timetable/model/courseColors';

const tileStyle = (event: CampusEvent, tones: Map<string, number>, line: Timeline) => { const tone = eventTone(tones, event, line.courseMeetings ?? line.meetings); return tone !== undefined ? courseToneStyle(tone) : undefined; };
const tileClass = (event: CampusEvent, record: ExamRecord | null) => event.kind === 'exam' ? `exam ${event.exam && wasChanged(record, event.exam) ? 'changed' : ''}` : event.kind === 'class' ? '' : event.kind;
/** Group repeated event short names in order, e.g. 计网（2 节）. */
function goneSummary(events: CampusEvent[]) {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.short, (counts.get(event.short) ?? 0) + 1);
    return [...counts].map(([name, count]) => count > 1 ? `${name}（${count} 节）` : name).join('、');
}
/** Free rooms are the rooms dimension of search, at a moment. */
const roomsAt = (date: string, min: number) => `/search/?scope=room&t=${momentText({ date, min })}`;

function NextBlock({ line, now }: { line: Timeline; now: Moment }) {
    const event = nextEvent(line, now);
    const placed = event && !unplaced(event.room);
    const [walking, setWalk] = useState<WalkEstimate | null>(null);
    const walk = walking?.target === event?.room ? walking : null;
    useEffect(() => {
        setWalk(null);
        if (!placed) return;
        let live = true;
        void walkTo(event!.room!).then(value => { if (live) setWalk(value); });
        return () => { live = false; };
    }, [event?.room, placed]); // eslint-disable-line
    if (!event) return null;
    const today = event.date === now.date;
    const during = today && event.start <= now.min;
    const caption = during ? `进行中，至 ${hm(event.end)}` : today ? `下一项 · 还有 ${durationText(event.start - now.min)}`
        : `下一项 · ${daysBetween(now.date, event.date) === 1 ? '明天' : dateLabel(event.date)}`;
    const exam = examDays(examAgenda(line.exams, now).upcoming, now.date)[0];
    return (
        <section className="next">
            <div className="l">
                <span className="cap">{caption}</span>
                <b>{hm(event.start)} {event.name}</b>
                <span className="m">{event.room ? roomLabel(event.room) : '课表没写地点'}{walk !== null && !during ? ` · 步行${routeDuration(walk.seconds)}到${walk.arrival}` : ''}</span>
                {exam && <span className="xam"><span className="tag">考试</span>{exam.days === 0 ? '今天' : exam.days === 1 ? '明天' : `${exam.days} 天后`} {exam.exams.map(item => `${courseName(item.course.name)} ${item.start}`).join('、')}</span>}
            </div>
            {placed && <a className="btn go" href={`/map/?nav=${encodeURI(event.room!)}`}>去这里</a>}
        </section>
    );
}

/** Under each day of the week: a dot for an exam, a softer one for lessons, so a glance shows the week's shape. */
function DayMarks({ line, date }: { line: Timeline; date: string }) {
    const events = eventsOn(line, date);
    const exam = events.some(event => event.kind === 'exam');
    const lessons = events.some(event => event.kind === 'class' || event.kind === 'lab');
    if (!exam && !lessons) return null;
    return <span className="marks">{lessons && <i className="lesson" />}{exam && <i className="exam" />}</span>;
}

export function DayView({ line, attending, day, now, isMe, record, order, onPick, onOpen, onTask }: { line: Timeline; attending: Timeline; day: string; now: Moment; isMe: boolean; record: ExamRecord | null; order: readonly EventKind[]; onTask: (task: Task) => void; onPick: (date: string) => void; onOpen: (event: CampusEvent) => void }) {
    const monday = startOfWeek(day);
    const [failed, setFailed] = useState(false);
    const today = day === now.date;
    const events = eventsOn(line, day);
    const tones = timelineTones(attending);
    const strip = (
        <div className="days">
            {Array.from({ length: 7 }, (_, index) => {
                const date = addDays(monday, index);
                return <button key={date} className={`${date === day ? 'on' : ''} ${date === now.date ? 'today' : ''}`} onClick={() => onPick(date)}>
                    {WEEKDAYS[index + 1]!.slice(1)}<b>{Number(date.slice(8))}</b><DayMarks line={line} date={date} />
                </button>;
            })}
        </div>
    );
    const head = isMe && today ? <NextBlock line={line} now={now} /> : null;
    // A deadline is independent of the time set aside to work on the task.
    const due = dueOn(line, day);
    const dues = due.length > 0 && <div className="dues">
        {failed && <p role="alert">{TASK_NOT_SAVED}</p>}
        <h3 className="sh">{day === now.date ? '今天' : dateLabel(day)}截止</h3>
        {due.map(task => <TaskRow key={task.id} task={task} onTask={onTask} setFailed={setFailed}>
            {task.due?.time !== undefined ? hm(task.due.time) : '当天结束'}
        </TaskRow>)}
    </div>;
    if (!events.length) return <>{head}{strip}{dues}{!due.length && <div className="empty">{line.holidays.get(day) ?? '这一天没有安排'}</div>}</>;
    const fold = today && isMe;
    const gone = fold ? events.filter(event => event.end <= now.min) : [];
    const live = fold ? events.filter(event => event.end > now.min) : events;
    const ended = gone.length > 0 && <details key={day} className="gone">
        <summary><span>已结束 {gone.length} 项 · {goneSummary(gone)}</span></summary>
        {gone.map(event => <button key={event.id} className="kv" onClick={() => onOpen(event)}>
            <span className="k">{hm(event.start)}</span><span className="v">{event.name}</span>
        </button>)}
    </details>;
    if (!live.length) return <>{head}{strip}{dues}{ended}<div className="empty">今天的课都上完了</div></>;
    // The campus day opens with the first period. Before that nobody looks for a room, and the column does not
    // stretch back to midnight: "now" joins it only within the hour before the day's first thing.
    const opens = minutesOf(line.periods[0]!.start);
    const awake = fold && now.min >= Math.min(opens, live[0]!.start) - 60;
    const free = Math.max(now.min, opens);
    const from = (awake ? Math.min(now.min, live[0]!.start) : live[0]!.start) - 14;
    const to = Math.max(Math.max(...live.map(event => event.end)) + 24, awake ? now.min + 20 : 0);
    const y = (minutes: number) => Math.round(minutes - from);
    const layered = layers(live, order);
    // The free-room links reserve space on the same track as the events.
    const gaps = clusters(live, order).flatMap((run, index, runs) => {
        const next = runs[index + 1];
        const start = Math.max(today ? Math.max(run.end, now.min) : run.end, opens);
        return next && next.start - start >= 30 && next.start - run.end >= 45
            ? [{ start, end: next.start, leadNow: false }] : [];
    });
    if (awake && live[0]!.start - free >= 45) gaps.unshift({ start: free, end: live[0]!.start, leadNow: free === now.min });
    const links = gaps.map(gap => ({ ...gap, center: y((gap.start + gap.end) / 2) }));
    const fitted = fitBands([
        ...layered.map(({ event, labelStart, labelEnd }) => ({
            start: y(event.start), end: y(event.end), labelStart: y(labelStart), labelEnd: y(labelEnd),
        })),
        ...links.map(({ center }) => ({ start: center - 10, end: center + 10 })),
    ], y(to), 18, 32);
    const hours: number[] = [];
    for (let time = Math.ceil(from / 60) * 60; time <= to; time += 60) hours.push(time);
    return (
        <>
            {head}{strip}{dues}
            {ended}
            <div className="tl" style={{ height: y(to) }}>
                {hours.map(time => <div key={time}><div className="hl" style={{ top: y(time) }} />{!(awake && Math.abs(time - now.min) < 16) && <div className="hn" style={{ top: y(time) }}>{time / 60}:00</div>}</div>)}
                {links.map(({ start, end, center, leadNow }) =>
                    <a key={start} className="gapbtn" style={{ top: center }} href={roomsAt(day, start)}>
                        <span>{leadNow ? '现在有空' : `空 ${durationText(end - start)}`} · </span>看这时的空教室<Chevron />
                    </a>)}
                {/* Everything on, at its own time, back to front: what is behind shows beside what is in front. */}
                {layered.map(({ event, under, labelStart, labelEnd }, i) => {
                    const band = fitted[i]!;
                    const compact = band.mode === 'compact' || band.mode === 'marker';
                    const time = hm(event.start) + '–' + hm(event.end);
                    const detail = [event.lab?.project, event.room && roomLabel(event.room)].filter(Boolean).join(' · ');
                    const title = [event.name, time, detail].filter(Boolean).join(' · ');
                    return (
                        <button key={event.id} title={title} aria-label={title}
                            className={`t ${tileClass(event, record)} ${event.task?.done ? 'done' : ''}`}
                            data-band={compact ? band.mode : undefined}
                            style={{ top: band.start, height: band.end - band.start, right: under * 8, ...tileStyle(event, tones, line) }} onClick={() => onOpen(event)}>
                            {compact ? <BriefLabel>{band.mode === 'compact' && `${event.name} · ${time}`}</BriefLabel>
                                : labelStart < labelEnd && <span className="day-label" style={{ top: labelStart - event.start, bottom: event.end - labelEnd }}>
                                <strong>{event.name}</strong>
                                <small><span className="time-range">{time}</span>{detail && ' · ' + detail}</small>
                            </span>}
                        </button>
                    );
                })}
                {awake && <div className="nowl" style={{ top: y(now.min) }}><b>{hm(now.min)}</b></div>}
            </div>
        </>
    );
}
