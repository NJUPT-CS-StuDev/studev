import './WeekView.css';
import { BriefLabel, fitBands, useBlockSize } from '@hicancan/linen-ui';
import { LayerButton } from '../LayerSheet';
import { layers as words } from '../../../../design/strings.json';
import { useMemo } from 'react';
import { weekAxis, weekFrame } from '@/world/week';
import type { TeachingMeeting } from '@/world/facts';
import { courseToneStyle, eventTone, timelineTones } from '@/timetable/model/courseColors';
import { offWeekLessons } from '@/timetable/model/weekPattern';
import { dueOn, eventsOn, layers, meetingAround, weekOfDate, type CampusEvent, type EventKind, type Timeline } from '@/world/events';
import type { Task } from '@/world/tasks';
import type { ExamRecord } from '@/world/data';
import { wasChanged } from '@/world/exams';
import { compactPlace, courseName, courseShort, roomLabel, roomShort } from '@/world/names';
import { addDays, hm, minutesOf, startOfWeek, WEEKDAYS, type Moment } from '@/world/time';

/** How far each thing behind shows beside the one in front of it. */
const EDGE = 5;

/** What a tile says under its name: where, a lab's said short, and where there is room that it is a lab (its edge says so too). */
const tileNote = (event: CampusEvent, wide: boolean) => event.lab
    ? `${wide ? '实验 · ' : ''}${event.lab.room ? roomShort(event.lab.room) : compactPlace(event.lab.short)}`
    : event.room ? (wide ? roomLabel(event.room) : roomShort(event.room)) : '';

export function WeekView({ line, attending, unconfigured, day, now, wide, record, previewRows, order, onOpen, onTask, onDay, onLayers }: { line: Timeline; attending: Timeline; unconfigured: boolean; day: string; now: Moment; wide: boolean; record: ExamRecord | null; previewRows: TeachingMeeting[]; order: readonly EventKind[]; onOpen: (event: CampusEvent) => void; onTask: (task: Task) => void; onDay: (date: string) => void; onLayers?: (() => void) | undefined }) {
    const monday = startOfWeek(day);
    const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
    const week = weekOfDate(line.term, monday);
    const events = days.map(date => eventsOn(line, date));
    const tones = useMemo(() => timelineTones(attending), [attending]);
    const hints = week ? offWeekLessons(line.meetings, week) : [];
    const ghosts = week ? previewRows.filter(meeting => meeting.weeks.includes(week)) : [];
    const dues = days.map(date => dueOn(line, date));
    const used = days.reduce((mask, date, i) =>
        date === day || date === now.date || events[i]!.length || dues[i]!.length ||
        hints.some(h => h.day === i + 1) || ghosts.some(g => g.weekday === i + 1) ? mask | (1 << i) : mask, 0);
    const { columns, bounds: [from, until] } = weekFrame(events.flat(), used, wide);
    const clock = new Map(line.periods.map(period => [period.period, { start: minutesOf(period.start), end: minutesOf(period.end) }]));
    const y = useMemo(() => weekAxis(line.periods), [line.periods]);
    const [axis, height] = useBlockSize<HTMLDivElement>();
    const px = (minutes: number) => height * y(minutes);
    const percent = (fraction: number) => (fraction * 100).toFixed(4) + '%';
    const span = (start: number, end: number) => ({ top: percent(y(start)), height: percent(y(end) - y(start)) });
    const inThisWeek = days.includes(now.date) && now.min >= from && now.min <= until;
    const hasDue = dues.some(list => list.length);
    const empty = !hasDue && !hints.length && !ghosts.length && !events.some(items => items.length);
    const hidden = empty && line !== attending && days.some(date => eventsOn(attending, date).length || dueOn(attending, date).length);
    const guides = line.periods.map(period => px(minutesOf(period.start)));
    // Every slot needs at least one whole number. Long breaks and outlying
    // events change the fraction of the axis occupied by a normal period.
    const shortest = Math.min(1, ...[...clock.values()].map(({ start, end }) => y(end) - y(start)).filter(length => length > 0));
    const lines = line.periods.map(period => <div key={period.period} className="hl" style={{ top: percent(y(minutesOf(period.start))) }} />);
    return (
        <div className="wk" role="region" aria-label="周课表" data-columns={columns} data-due={hasDue || undefined} style={{
            gridTemplateColumns: (wide ? '66px' : '34px') + ' repeat(' + columns + ', minmax(0, 1fr))',
            gridTemplateRows: `max-content max-content minmax(${Math.ceil((wide ? 16 : 14) / shortest)}px, 1fr)`,
        }}>
            <div className="corner">
                <div className="week-controls">
                    {onLayers && <LayerButton open={onLayers} />}
                    {inThisWeek && <time>{hm(now.min)}</time>}
                </div>
                {hasDue && <span className="due-k">截止</span>}
            </div>
            {days.slice(0, columns).map((date, index) => {
                const holiday = line.holidays.get(date);
                const tasks = dues[index]!;
                const [task] = tasks;
                const dayNumber = Number(date.slice(8));
                return <div key={date} className={'dh' + (date === now.date ? ' today' : '') + (index >= 5 ? ' weekend' : '')}>
                    <button className="week-date" aria-label={date + ' ' + WEEKDAYS[index + 1] + '，查看当天'} onClick={() => onDay(date)}>
                        {WEEKDAYS[index + 1]}<small>{hasDue && !wide ? dayNumber : holiday ?? <><span>{Number(date.slice(5, 7))}/</span>{dayNumber}</>}</small>
                    </button>
                    {task && <div className="due">
                        {tasks.length === 1 || wide ? <button className={task.done ? 'task-done' : ''} onClick={() => onTask(task)} title={task.title} aria-label={task.title}>{task.done ? '✓ ' + task.title : task.title}</button> : null}
                        {tasks.length > 1 && <button aria-label={'查看当天 ' + tasks.length + ' 项待办到期'} onClick={() => onDay(date)}>{wide ? '+' + (tasks.length - 1) : tasks.length + ' 项'}</button>}
                    </div>}
                </div>;
            })}
            <div className="ax" ref={axis}>
                {line.periods.map(p => <span key={p.period} title={p.start + ' – ' + p.end} style={span(minutesOf(p.start), minutesOf(p.end))}>
                    {p.period}<small>{p.start}<span className="end-time"><br />{p.end}</span></small>
                </span>)}
            </div>
            {days.slice(0, columns).map((date, index) => {
                const past = (end: number) => date < now.date || (date === now.date && end <= now.min);
                const today = events[index]!;
                // A lesson off this week keeps its place, greyed, only where nothing is on that week.
                const quiet = line.holidays.has(date) ? [] : hints.filter(hint => {
                    if (hint.day !== index + 1) return false;
                    const [start, end] = [clock.get(hint.periods[0])?.start, clock.get(hint.periods[1])?.end];
                    return start !== undefined && end !== undefined && !today.some(event => event.start < end && start < event.end);
                });
                const previews = ghosts.filter(meeting => meeting.weekday === index + 1);
                const layered = layers(today, order);
                const fitted = fitBands([
                    ...layered.map(({ event, labelStart, labelEnd }) => ({
                        start: px(event.start), end: px(event.end), labelStart: px(labelStart), labelEnd: px(labelEnd),
                    })),
                    ...[...quiet, ...previews].map(({ periods }) => ({
                        start: px(clock.get(periods[0])!.start), end: px(clock.get(periods[1])!.end),
                    })),
                ], height, wide ? 16 : 14, wide ? 28 : 32, guides);
                return (
                    <div key={date} className={`col ${line.holidays.has(date) ? 'off' : index >= 5 ? 'weekend' : ''}`}>
                        {lines}
                        {quiet.map(hint => {
                            const start = clock.get(hint.periods[0])!.start;
                            const end = clock.get(hint.periods[1])!.end;
                            const event = meetingAround(line, hint.id, monday);
                            return <button key={hint.id} className="t quiet" style={span(start, end)} onClick={() => event && onOpen(event)}>
                                <span className="tile-label"><strong>{event && event.name !== courseName(hint.course) ? event.name : wide ? courseName(hint.course) : courseShort(hint.course)}</strong><small>{hint.label}</small></span>
                            </button>;
                        })}
                        {/* Everything on, at its own time, back to front: what is behind shows beside what is in front. */}
                        {layered.map(({ event, under, labelStart, labelEnd }, i) => {
                            const band = fitted[i]!;
                            const compact = band.mode === 'compact' || band.mode === 'marker';
                            const tone = eventTone(tones, event, line.courseMeetings ?? line.meetings);
                            const note = tileNote(event, wide);
                            const duration = y(event.end) - y(event.start);
                            const title = [event.name, hm(event.start) + ' – ' + hm(event.end), tileNote(event, true)].filter(Boolean).join(' · ');
                            return <button key={event.id} title={title} aria-label={date + " " + title + (under ? '，下方还有 ' + under + ' 项' : '')}
                                className={['t', event.kind, !event.exam && past(event.end) && 'past', event.exam && wasChanged(record, event.exam) && 'changed', event.task?.done && 'done'].filter(Boolean).join(' ')}
                                data-band={compact ? band.mode : undefined}
                                style={{ ...(compact ? { top: band.start, height: band.end - band.start } : span(event.start, event.end)), right: 'min(40%,' + (2 + under * EDGE) + 'px)', ...(tone !== undefined ? courseToneStyle(tone) : {}) }} onClick={() => onOpen(event)}>
                                {compact ? <BriefLabel>{band.mode === 'compact' && (wide ? event.name : event.short)}</BriefLabel>
                                    : labelStart < labelEnd && <span className="tile-label" style={{
                                    top: percent((y(labelStart) - y(event.start)) / duration),
                                    height: percent((y(labelEnd) - y(labelStart)) / duration),
                                }}><strong>{wide && event.name.length <= 10 ? event.name : event.short}</strong>{note && <small>{note}</small>}</span>}
                            </button>;
                        })}
                        {previews.map(meeting => {
                            const start = clock.get(meeting.periods[0])!.start;
                            const end = clock.get(meeting.periods[1])!.end;
                            const clash = (line === attending ? today : eventsOn(attending, date)).some(event => event.meeting?.id !== meeting.id && event.start < end && start < event.end);
                            return <div key={meeting.id} className={`t ${clash ? 'clash' : 'ghost'}`} style={span(start, end)}><span className="tile-label"><strong>{courseShort(meeting.course.name)}</strong><small>{roomShort(meeting.room)}</small></span></div>;
                        })}
                        {inThisWeek && date === now.date && <div className="wnow" data-busy={today.some(e => e.start <= now.min && now.min < e.end) || undefined} style={{ top: percent(y(now.min)) }} />}
                    </div>
                );
            })}
            {empty && <p className="week-empty" role="status">{hidden ? words.weekHidden : unconfigured ? words.weekStart : words.weekEmpty}</p>}
        </div>
    );
}
