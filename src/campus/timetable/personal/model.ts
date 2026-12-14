import type { Exam, TeachingMeeting, TeachingTerm } from '@/world/facts';
import { addDays } from '@/world/time';

export interface Seat {
    code: string; name: string; campus: string; location: string;
    date: string; start: string; end: string;
}
export interface Lesson {
    name: string; campus: string; location: string; teacher: string;
    weekday: number; periods: [number, number]; weeks: number[];
}
export interface End { date: string; period: number; name: string }
export type Ends = Record<string, End>;
interface Import<T> { at: string; rows: T[] }
export interface Plan {
    courses?: Import<Lesson>;
    exams?: Import<Seat> & { added?: Seat[]; skip?: string[] };
    last?: Ends;
}
export const when = (at: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(at));
export interface Projection { meetings: TeachingMeeting[]; local: number; exams: Exam[]; matched: string[]; checked?: string | null; coursesPending?: boolean }
export const empty: Projection = { meetings: [], local: 0, exams: [], matched: [] };
export const hasPlan = (plan: Plan) => Boolean(plan.courses || plan.exams || Object.keys(plan.last ?? {}).length);

export function seatOf(exam: Exam): Seat | null {
    if (!exam.course.code || !exam.campus) return null;
    const { date, start, end, campus, location } = exam;
    return { name: exam.course.name, code: exam.course.code, date, start, end, campus, location };
}

export function endOf(meeting: TeachingMeeting, date: string): End {
    return { date, period: meeting.periods[1], name: meeting.course.name };
}
function later(date: string, meeting: TeachingMeeting, end: End) {
    return date > end.date || date === end.date && meeting.periods[1] > end.period;
}

/** The bound is inclusive, across all weekday patterns of the same teaching class. */
export function finish(term: TeachingTerm, rows: TeachingMeeting[], last: Ends = {}) {
    if (!Object.keys(last).length) return rows;
    const starts = new Map(term.weeks.map(w => [w.week, w.start]));
    return rows.flatMap(row => {
        const bound = last[row.teaching_class.id];
        if (!bound) return [row];
        const weeks = row.weeks.filter(w => {
            const monday = starts.get(w);
            return !monday || !later(addDays(monday, row.weekday - 1), row, bound);
        });
        return weeks.length ? [{ ...row, weeks }] : [];
    });
}

export function affected(term: TeachingTerm, rows: TeachingMeeting[], holidays: Map<string, string>, group: string, end: End) {
    const changes: string[] = [];
    for (const row of rows) if (row.teaching_class.id === group) {
        for (const w of term.weeks) if (row.weeks.includes(w.week)) {
            const date = addDays(w.start, row.weekday - 1);
            if (!holidays.has(date) && later(date, row, end)) changes.push(`${date} 第 ${row.periods.join('–')} 节`);
        }
    }
    return changes.sort();
}
