import type { TeachingPeriod, TeachingTerm } from './facts';

export interface Semester { term: TeachingTerm; periods: TeachingPeriod[] }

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
