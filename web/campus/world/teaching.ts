import { query } from './core';
import type { CalendarTerm } from './data';
import type { TeachingMeeting, TeachingPeriod, TeachingTerm } from './facts';
import { minutesOf } from './time';

const epoch = (date: string) => Date.parse(date) / 86_400_000;
const day = (epoch: number) => new Date(epoch * 86_400_000).toISOString().slice(0, 10);
const calendar = new WeakMap<TeachingTerm, { first: number; days: Int32Array }>();
const weeks = (term: TeachingTerm) =>
    [term.weeks.length, ...term.weeks.flatMap(w => [w.week, epoch(w.start), epoch(w.end)])];

type DayPart = 'out' | 'term' | 'break' | 'opening';
export interface TermDay { date: string; part: DayPart }

export function termGrid(term: TeachingTerm, calendar?: CalendarTerm, following?: CalendarTerm, run = false) {
    const pause = !run && calendar?.break;
    const table = query('studev_term_grid', [
        epoch(calendar?.start ?? term.weeks[0]!.start), epoch(calendar?.end ?? term.weeks.at(-1)!.end),
        pause ? epoch(pause.start) : 0, pause ? epoch(pause.end) : 0,
        following ? epoch(following.start) : 0, following ? epoch(following.end) : 0,
        ...Array(55 * 8).fill(0),
    ]);
    const parts: DayPart[] = ['out', 'term', 'break', 'opening'];
    const rows = Array.from({ length: table[1]! }, (_, index) => {
        const monday = table[0]! + index * 7;
        const at = 4 + index * 8;
        const number = table[at]!;
        const label = number > 0 ? String(number) : number === -1 ? calendar!.break!.name : number === -2 ? '开学' : '';
        const days: TermDay[] = Array.from({ length: 7 }, (_, i) => ({ date: day(monday + i), part: parts[table[at + i + 1]!]! }));
        return { number, label, days };
    });
    return { rows, duration: table[2]!, opening: table[3] ? day(table[3]) : null };
}

export function weekOfDate(term: TeachingTerm, date: string) {
    if (!term.weeks.length) return null;
    let table = calendar.get(term);
    if (!table) {
        const first = epoch(term.weeks[0]!.start);
        const size = epoch(term.weeks.at(-1)!.end) - first + 1;
        if (!Number.isInteger(size) || size < 1 || size > 366) throw new RangeError('学期日期超出范围。');
        table = { first, days: query('studev_calendar', [first, ...weeks(term), ...Array(size).fill(0)]).slice(-size) };
        calendar.set(term, table);
    }
    return table.days[epoch(date) - table.first] || null;
}

interface Bound { date: string; period: number }
interface Sitting { meeting: TeachingMeeting; start: number; end: number }
interface Line { term: TeachingTerm; meetings: TeachingMeeting[]; periods: TeachingPeriod[]; holidays: Map<string, string> }
const calendars = new WeakMap<Line, Map<string, Sitting[]>>();

/** A single kernel call expands all patterns. The index is local to this immutable selection. */
export function lessons(term: TeachingTerm, rows: TeachingMeeting[], holidays: Map<string, string>,
    periods: TeachingPeriod[], ends: Record<string, Bound> = {}) {
    const words = [...weeks(term), holidays.size, ...Array.from(holidays.keys(), epoch),
        periods.length, ...periods.flatMap(p => [p.period, minutesOf(p.start), minutesOf(p.end)])];
    const first = words.length;
    for (const row of rows) {
        const bound = ends[row.teaching_class.id];
        words.push(row.weekday, ...row.periods, bound ? epoch(bound.date) : 2147483647, bound?.period ?? 0, row.weeks.length);
        for (const week of row.weeks) words.push(week, 0);
    }
    const data = query('studev_lessons', words);
    let at = first;
    return rows.map(meeting => {
        const start = data[at + 1]!, end = data[at + 2]!;
        at += 6;
        const dates = meeting.weeks.map(week => {
            const date = data[at++]!, status = data[at++]!;
            return { week, date: status ? day(date) : '', status };
        });
        return { meeting, start, end, dates };
    });
}

export function lessonsOn(line: Line, date: string): Sitting[] {
    let days = calendars.get(line);
    if (!days) {
        days = new Map();
        for (const { meeting, start, end, dates } of lessons(line.term, line.meetings, line.holidays, line.periods)) {
            for (const sitting of dates) if (sitting.status === 1 && start >= 0) {
                const items = days.get(sitting.date) ?? [];
                items.push({ meeting, start, end });
                days.set(sitting.date, items);
            }
        }
        calendars.set(line, days);
    }
    return days.get(date) ?? [];
}
