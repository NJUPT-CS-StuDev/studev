import { validGuide, validHelp, type Guide, type CampusHelp } from './guide.ts';
import type { CalendarTerm } from './data';
import type { TeachingPeriod, TeachingTerm } from './facts';

export interface Semester { term: TeachingTerm; periods: TeachingPeriod[] }

export const termLabel = (id: string) => id.endsWith('-1') ? '第一学期' : '第二学期';

export const validDay = (value: string) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value);
export const validTime = (value: string) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Never splice the calendar of one semester into another. */
export function validSemester(value: unknown, id: string): value is Semester {
    const { term, periods } = (value ?? {}) as Semester;
    if (!term || !Number.isInteger(term.year) || !Number.isInteger(term.number) || term.term !== id || id !== [term.year, term.year + 1, term.number].join('-')) return false;
    return Array.isArray(term.weeks) && term.weeks.length > 0 && term.weeks.every((w, i, all) =>
        w?.week === i + 1 && validDay(w.start) && validDay(w.end) && w.start <= w.end &&
        Date.parse(w.end) - Date.parse(w.start) <= 6 * 86400000 &&
        (i === all.length - 1 || Date.parse(w.end) - Date.parse(w.start) === 6 * 86400000) &&
        (!i || Date.parse(w.start) - Date.parse(all[i - 1]!.start) === 7 * 86400000))
        && Array.isArray(periods) && periods.length > 0 && periods.every((p, i, all) =>
            p?.period === i + 1 && validTime(p.start) && validTime(p.end) && p.start < p.end &&
            (!i || all[i - 1]!.end <= p.start));
}

export type AcademicTerm = Semester & { exams: boolean; labs: boolean };
export interface AcademicYear { guide: Guide; help: CampusHelp; calendar: CalendarTerm[]; semesters: AcademicTerm[] }
export interface ScheduleRef { teaching: string; exams: boolean; labs: boolean }
type Release = { teaching: string; exams?: string | null; labs?: string | null };

export function schedules(release: Release, terms: { start: string; number: number; schedule?: ScheduleRef }[]) {
    const clocks = terms.flatMap(term => term.schedule ? [{ ...term.schedule, start: term.start, number: term.number }] : []);
    if (!clocks.length) return [{ teaching: release.teaching, exams: release.exams === release.teaching, labs: release.labs === release.teaching }];
    for (const clock of clocks) {
        if (!/^\d{4}-\d{4}-[12]$/.test(clock.teaching) || !clock.teaching.endsWith('-' + clock.number) || !validDay(clock.start)) throw new Error('校历与课表不一致');
    }
    return clocks.sort((a, b) => a.start.localeCompare(b.start));
}

/** Build the cached shape from one edition. An omitted optional group withdraws all its entries. */
export function academicYear({ terms, guide, help = {} }: { terms: CalendarTerm[]; guide: Guide; help?: CampusHelp }, semesters: AcademicTerm[]) {
    return { calendar: terms, semesters, guide, help };
}

export function validYear(year: unknown, release: Release): year is AcademicYear {
    const { semesters: value, calendar, guide, help } = (year ?? {}) as AcademicYear;
    if (!validGuide(guide) || !validHelp(help)) return false;
    if (!Array.isArray(calendar) || !calendar.length || !calendar.every(term => {
        const validSpan = (item: { start: string; end: string }) => validDay(item?.start) && validDay(item.end)
            && item.start <= item.end && Date.parse(item.end) - Date.parse(item.start) <= 366 * 86400000;
        return validSpan(term) && (!term.break || validSpan(term.break)) && Array.isArray(term.holidays)
            && Array.isArray(term.events) && [...term.holidays, ...term.events].every(validSpan);
    })) return false;
    if (!Array.isArray(value) || !value.length || !value.every((item, i) => typeof item?.exams === 'boolean' && typeof item?.labs === 'boolean'
        && validSemester(item, item.term?.term)
        && calendar.some(term => term.start === item.term.weeks[0]!.start && term.number === item.term.number)
        && (!i || (item.term.year === value[0]!.term.year && item.term.number > value[i - 1]!.term.number
            && item.term.weeks[0]!.start > value[i - 1]!.term.weeks.at(-1)!.end)))) return false;
    const primary = value.find(s => s.term.term === release.teaching);
    return !!primary && primary.exams === (release.teaching === release.exams) && primary.labs === (release.teaching === release.labs);
}

/** Breaks stay with the preceding term. A timetable published early cannot steal today's classes. */
export function semesterAt<T extends Semester>(year: T[], date: string): T {
    return year.findLast(s => s.term.weeks[0]!.start <= date) ?? year[0]!;
}

export async function readYear(base: string, release: Release, signal: AbortSignal) {
    const response = await fetch(`${base}/calendar.json`, { signal });
    if (!response.ok) throw new Error('校历暂时无法读取');
    const calendar = await response.json();
    const refs = schedules(release, calendar.terms);
    const semesters = await Promise.all(refs.map(async ref => {
        const clock = await readSemester(base, ref.teaching, signal);
        if ('start' in ref && clock.term.weeks[0]!.start !== ref.start) throw new Error('学期日期不一致');
        return { ...clock, exams: ref.exams, labs: ref.labs };
    }));
    const year: unknown = academicYear(calendar, semesters);
    if (!validYear(year, release)) throw new Error('学期时间不完整');
    return year;
}

/** The release identifies the semester. Its teaching groups are independent of the clock. */
export async function readSemester(base: string, id: string, signal: AbortSignal): Promise<Semester> {
    const read = async (name: string) => {
        const response = await fetch(`${base}/teaching/${id}/${name}.json`, { signal });
        if (!response.ok) throw new Error('无法读取学期时间');
        return response.json();
    };
    const [term, periods] = await Promise.all([read('term'), read('periods')]);
    const semester = { term, periods };
    if (!validSemester(semester, id)) throw new Error('学期时间不完整');
    return semester;
}
