import { describe, expect, it } from 'vitest';
import { SEMESTER } from './config';
import { validSemester } from './semester';

describe('packaged semester', () => {
    const id = SEMESTER.term.term;

    it('has its own usable clock, independent of access to the campus catalogue', () => {
        expect(validSemester(SEMESTER, id)).toBe(true);
        expect(validSemester(SEMESTER, id + '-next')).toBe(false);
    });

    it('rejects a gap inside the term, but permits a shorter final week', () => {
        const calendar = structuredClone(SEMESTER);
        const weeks = calendar.term.weeks;
        weeks.at(-1)!.end = weeks.at(-1)!.start;
        expect(validSemester(calendar, id)).toBe(true);
        weeks[0]!.end = weeks[0]!.start;
        expect(validSemester(calendar, id)).toBe(false);
    });

    it('rejects invalid times, dates and overlapping periods', () => {
        const calendar = structuredClone(SEMESTER);
        calendar.periods[1]!.start = calendar.periods[0]!.start;
        expect(validSemester(calendar, id)).toBe(false);
        calendar.periods[1]!.start = '28:30';
        expect(validSemester(calendar, id)).toBe(false);
        const term = structuredClone(SEMESTER.term);
        term.weeks.at(-1)!.end = '2027-02-31';
        expect(validSemester({ term, periods: SEMESTER.periods }, id)).toBe(false);
    });
});
