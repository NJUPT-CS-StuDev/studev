import { mornings } from './mornings';
import { arrange } from './layers';
import { lessonsOn, weekOfDate } from './teaching';
import { examWarning } from './exams';
// A person or room unfolded along time: lessons, labs, exams, the school calendar, 早锻炼 and one's own tasks on one line.
import type { Exam, Lab, TeachingMeeting, TeachingPeriod, TeachingTerm } from '@/world/facts';
import { courseName, courseShort } from './names';
import type { CalendarTerm, MorningRun } from './data';
import type { Task } from './tasks';
import { eventPreference, type Avoidance, type EventPreferences } from './schedule';
import { personalCourseName } from '@/timetable/model/courses';
import { addDays, daysBetween, minutesOf, startOfWeek, weekdayOf, type Moment } from './time';

export interface CampusEvent {
    kind: 'class' | 'lab' | 'exam' | 'run' | 'task';
    id: string; date: string; name: string; short: string; start: number; end: number;
    room: string | null; teachers: string[];
    meeting?: TeachingMeeting; lab?: Lab; exam?: Exam; task?: Task;
    avoid?: Avoidance; layer?: number;
}
export type EventKind = CampusEvent['kind'];

/** A task given a time but no end occupies half an hour. */
export const TASK_MINUTES = 30;
export const layers = (events: CampusEvent[], order?: readonly EventKind[]) => arrange(events, order).layers;
export const clusters = (events: CampusEvent[], order?: readonly EventKind[]) => arrange(events, order).clusters;
/**
 * The mornings someone put down for 早锻炼, and the bonus or penalty the sports office recorded.
 * A morning put down and gone by counts as run: people mostly go, so only a missed one is touched
 * (taken off). There is nothing to mark after the fact.
 */
export interface RunPlan { rule: MorningRun; days: string[]; adjust: number }
export interface Timeline {
    term: TeachingTerm; periods: TeachingPeriod[]; meetings: TeachingMeeting[]; labs: Lab[]; exams: Exam[];
    holidays: Map<string, string>; run: RunPlan | null;
    /** One's own tasks, steps included; only someone's own line has any. */
    tasks: Task[];
    preferences?: EventPreferences;
    /** Exams one has taken away from one's own line: shown greyed, never reminded of. */
    skippedExams?: Exam[];
    names?: Record<string, string>;
    /** Course facts for names and links, including lectures this person does not attend. */
    courseMeetings?: TeachingMeeting[];
}

export { weekOfDate };
/**
 * The days without lessons, by name. The school calendar writes public holidays and a few school
 * events (运动会, 校庆日); it does not say the events stop lessons, but they do, all day, by custom.
 * The calendar data keeps only such events in `events`, so every one of them is a day off here.
 */
export function holidayMap(terms: CalendarTerm[]) {
    const days = new Map<string, string>();
    for (const term of terms) {
        for (const item of [...term.holidays, ...term.events]) {
            for (let date = item.start; date <= item.end; date = addDays(date, 1)) days.set(date, days.has(date) ? `${days.get(date)}、${item.name}` : item.name);
        }
    }
    return days;
}

/** A timeline is a complete, immutable selection. Changing any input replaces the line. */
const timelines = new WeakMap<Timeline, Map<string, CampusEvent[]>>();
export function eventsOn(line: Timeline, date: string): CampusEvent[] {
    let days = timelines.get(line);
    if (!days) timelines.set(line, days = new Map());
    let events = days.get(date);
    if (!events) days.set(date, events = project(line, date));
    return events;
}

function project(line: Timeline, date: string): CampusEvent[] {
    const out: CampusEvent[] = lessonsOn(line, date).map(({ meeting, start, end }) => ({
        kind: 'class', id: meeting.id + '@' + date, date, name: courseName(meeting.course.name), short: courseShort(meeting.course.name),
        start, end, room: meeting.room ?? meeting.location, teachers: meeting.teachers.map(teacher => teacher.name), meeting,
    }));
    // A lab is set for its date, so it stands even on a day the school calendar stops lessons: the sheet does not
    // say it moved, and the day's name shows beside it for the person to judge.
    for (const lab of line.labs) {
        if (lab.date !== date) continue;
        out.push({
            kind: 'lab', id: lab.id, date, name: courseName(lab.course.name), short: courseShort(lab.course.name),
            start: minutesOf(lab.start), end: minutesOf(lab.end), room: lab.room ?? lab.place, teachers: lab.teachers, lab,
        });
    }
    for (const exam of line.exams) {
        if (exam.date !== date) continue;
        out.push({
            kind: 'exam', id: exam.id, date, name: courseName(exam.course.name), short: courseShort(exam.course.name),
            start: minutesOf(exam.start), end: minutesOf(exam.end), room: exam.room ?? exam.location, teachers: exam.teacher ? [exam.teacher] : [], exam,
        });
    }
    // A task with a time stands at it; its steps go with it, not on the line.
    for (const task of line.tasks) {
        if (task.parent || task.date !== date || task.start === undefined) continue;
        out.push({ kind: 'task', id: task.id, date, name: task.title, short: task.title, start: task.start, end: task.end ?? Math.min(1440, task.start + TASK_MINUTES), room: null, teachers: [], task });
    }
    if (line.run?.days.includes(date)) {
        out.push({ kind: 'run', id: `run@${date}`, date, name: '早锻炼', short: '早锻炼', start: minutesOf(line.run.rule.time[0]), end: minutesOf(line.run.rule.time[1]), room: null, teachers: [] });
    }
    return arrange(out.map(event => {
        const item = event.meeting ?? event.lab ?? event.exam;
        const name = item ? personalCourseName(item, line.courseMeetings ?? line.meetings, line.names) : undefined;
        const prefix = examWarning(event.exam);
        return { ...event, name: prefix + (name ?? event.name), short: prefix + (name ?? event.short), ...eventPreference(event, line.term.term, line.preferences) };
    })).time;
}

/** The tasks due by the end of a day, with no time of their own. */
export const dueOn = (line: Timeline, date: string) => line.tasks.filter(task => !task.parent && task.due?.date === date);
/** The school day is the default frame; personal events can extend it through the whole day. */
export const timeBounds = (events: CampusEvent[]): [number, number] => [
    Math.max(0, Math.min(480, ...events.map(event => event.start)) - 4),
    Math.min(1440, Math.max(1268, ...events.map(event => event.end + 4))),
];

/** What else is on at the same time as an event. */
export const overlapping = (line: Timeline, event: CampusEvent) => arrange(eventsOn(line, event.date), undefined, event).overlaps;

/** Other lessons at this lesson's weekday and periods that do not meet this week: the week view shows one block per slot, these are hidden behind it. */
export function sharingSlot(line: Timeline, event: CampusEvent): TeachingMeeting[] {
    const own = event.meeting;
    const week = weekOfDate(line.term, event.date);
    if (!own || week === null) return [];
    return line.meetings.filter(other => other.id !== own.id && other.weekday === own.weekday && !other.weeks.includes(week)
        && other.periods[0] <= own.periods[1] && own.periods[0] <= other.periods[1] && week >= Math.min(...other.weeks) && week <= Math.max(...other.weeks));
}

/** A lesson where it next meets from a date on, or else where it last met: what a lesson off that week opens. */
export function meetingAround(line: Timeline, meetingId: string, from: string): CampusEvent | null {
    const find = (date: string) => eventsOn(line, date).find(event => event.meeting?.id === meetingId) ?? null;
    for (let date = from; date <= line.term.weeks.at(-1)!.end; date = addDays(date, 1)) { const found = find(date); if (found) return found; }
    for (let date = addDays(from, -1); date >= line.term.weeks[0]!.start; date = addDays(date, -1)) { const found = find(date); if (found) return found; }
    return null;
}

/** The next lesson, lab or exam: not 早锻炼, optional on any given morning, nor one's own task. Of two starting together, the one in front. */
export function nextEvent(line: Timeline, now: Moment, horizon = 40): CampusEvent | null {
    for (let offset = 0; offset < horizon; offset++) {
        const date = addDays(now.date, offset);
        for (const event of eventsOn(line, date)) if (event.kind !== 'run' && event.kind !== 'task' && (offset > 0 || event.end > now.min)) return event;
    }
    return null;
}

/**
 * The next lesson of a course not yet begun, by the course's identity: what "before the next class" means for a task.
 * A lesson already under way does not count; the one after it does.
 */
export function nextLesson(line: Timeline, course: string, now: Moment, identity: (meeting: TeachingMeeting) => string, horizon = 140): CampusEvent | null {
    for (let offset = 0; offset < horizon; offset++) {
        const date = addDays(now.date, offset);
        for (const event of eventsOn(line, date)) if (event.kind === 'class' && event.meeting && identity(event.meeting) === course && (offset > 0 || event.start > now.min)) return event;
    }
    return null;
}

export function upcomingExams(line: Timeline, today: string) {
    return line.exams.filter(exam => exam.date >= today).sort((left, right) => left.date.localeCompare(right.date) || left.start.localeCompare(right.start))
        .map(exam => ({ exam, days: daysBetween(today, exam.date) }));
}

/** A morning put down counts as run once its time is over. */
export const runGone = (rule: MorningRun, date: string, now: Moment) => date < now.date || (date === now.date && now.min >= minutesOf(rule.time[1]));

export const runTally = ({rule, days, adjust}: RunPlan, now: Moment) => mornings(rule, days, adjust, now).tally;

/** One tap puts a morning down or takes it off, past or ahead. */
export const toggleRun = (days: string[], date: string): string[] =>
    days.includes(date) ? days.filter(day => day !== date) : [...days, date].sort();

/** Every morning in the term one can run, in order. */
export const runDates = (rule: MorningRun, holidays: Map<string, string>) =>
    mornings(rule, [], 0, { date: rule.start, min: 0 }, holidays).available;

export const planRuns = ({ rule, days, adjust }: RunPlan, line: Timeline, now: Moment) =>
    mornings(rule, days, adjust, now, line.holidays, date =>
        eventsOn(line, date).some(event => (event.kind === 'class' || event.kind === 'lab') && event.start <= 480)).proposal;

/** The grade a class is in during the given academic year's term: 1 for 大一. */
export const gradeOf = (classGrade: string | null | undefined, term: TeachingTerm) => classGrade ? term.year - Number(classGrade) + 1 : null;

/**
 * The week a "now" view shows: this one while something in it is still ahead, otherwise the week of
 * the next thing. On a Sunday evening that is next week. Same rule as the day: what is left, or the
 * next day that has something.
 */
export function weekShown(line: Timeline, now: Moment): string {
    for (let offset = 0; offset < 60; offset++) {
        const date = addDays(now.date, offset);
        if (dueOn(line, date).some(task => !task.done) || eventsOn(line, date).some(event => event.kind !== 'run' && !event.task?.done && (offset > 0 || event.end > now.min))) return startOfWeek(date);
    }
    return startOfWeek(now.date);
}

/** The last day with a lesson or a lab on this line: where the term's teaching ends. */
export function lastLesson(line: Timeline): string | null {
    const first = line.term.weeks[0]?.start;
    for (let date = line.term.weeks.at(-1)?.end; first && date && date >= first; date = addDays(date, -1)) {
        if (eventsOn(line, date).some(event => event.kind === 'class' || event.kind === 'lab')) return date;
    }
    return null;
}

/** Exams still ahead, one entry per day, in order: people prepare by the day, not by the paper. */
export function examDays(line: Timeline, today: string) {
    const days = new Map<string, Exam[]>();
    for (const { exam } of upcomingExams(line, today)) days.set(exam.date, [...(days.get(exam.date) ?? []), exam]);
    return [...days].map(([date, exams]) => ({ date, days: daysBetween(today, date), exams }));
}
