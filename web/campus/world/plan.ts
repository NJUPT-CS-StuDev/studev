import type { Lab, ExamPlaceTime, Exam, TeachingMeeting, TeachingTerm } from '@/world/facts';
import { lessons } from '@/world/teaching';

export interface Seat extends ExamPlaceTime {
    code: string; name: string;
    confirmation?: { at: string; revision: string; slot: ExamPlaceTime };
}
export const seats = (plan: Plan) => [...(plan.exams?.rows ?? []), ...(plan.exams?.added ?? [])];
export const effective = (row: Seat): Seat => row.confirmation ? { ...row, ...row.confirmation.slot } : row;
export interface Lesson {
    name: string; campus: string; location: string; teacher: string;
    weekday: number; periods: [number, number]; weeks: number[];
    binding?: { id: string; group: string; code?: string };
}
export interface End { date: string; period: number; name: string }
export type Ends = Record<string, End>;
interface Import<T> { at: string; rows: T[] }
export interface Plan {
    labs?: Import<Lab>;
    courses?: Import<Lesson>;
    exams?: { at?: string; rows: Seat[]; added?: Seat[]; skip?: string[]; dismissed?: Record<string, string> };
    last?: Ends;
}
export const when = (at: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(at));
export interface Projection { resolved: Lesson[]; meetings: TeachingMeeting[]; local: number; exams: Exam[]; matched: string[]; retained: Exam[]; pending: number; unavailable: boolean; checked?: string | null; coursesPending?: boolean }
export const empty: Projection = { resolved: [], meetings: [], local: 0, exams: [], matched: [], retained: [], pending: 0, unavailable: false };
export const hasPlan = (plan: Plan) => Boolean(plan.labs || plan.courses || plan.exams || Object.keys(plan.last ?? {}).length);

export type LinkBasis = 'code' | 'name' | 'campus';
export interface Related {
    links: { group: string; exam: string; basis: LinkBasis }[];
    suggestions: { name: string; campus: string; code: string; basis: LinkBasis; sessions: number; options: Seat[] }[];
}
export function seatOf(exam: Exam): Seat | null {
    if (!exam.course.code || !exam.campus) return null;
    const { date, start, end, campus, location } = exam;
    return { name: exam.course.name, code: exam.course.code, date, start, end, campus, location };
}

export function endOf(meeting: TeachingMeeting, date: string): End {
    return { date, period: meeting.periods[1], name: meeting.course.name };
}

export function finish(term: TeachingTerm, rows: TeachingMeeting[], last: Ends = {}) {
    if (!Object.keys(last).length) return rows;
    return lessons(term, rows, new Map(), [], last).flatMap(({ meeting, dates }) => {
        const weeks = dates.filter(d => d.status < 3).map(d => d.week);
        return weeks.length === dates.length ? [meeting] : weeks.length ? [{ ...meeting, weeks }] : [];
    });
}

export function affected(term: TeachingTerm, rows: TeachingMeeting[], holidays: Map<string, string>, group: string, end: End) {
    return lessons(term, rows, holidays, [], { [group]: end }).flatMap(({ meeting, dates }) =>
        dates.filter(d => d.status === 3).map(d => d.date + ' 第 ' + meeting.periods.join('–') + ' 节')).sort();
}
