import { describe, expect, it } from 'vitest';
import { validGuide } from './guide';
import { SEMESTER, DATA_RELEASE, SCHOOL_YEAR, SCHOOL_CALENDAR, guide } from './config';
import { academicYear, validYear, validSemester } from './semester';

describe('packaged semester', () => {
    const id = SEMESTER.term.term;

    it('keeps notices optional by term, validates both school links and accepts withdrawal', () => {
        expect(validGuide(guide)).toBe(true);
        expect(validGuide({ ...guide, notices: {} })).toBe(true);
        expect(validGuide({ ...guide, notices: { [id]: ['改稿'] }, exams: ['选择学年'] })).toBe(true);
        for (const notices of [{ [id]: [] }, { [id]: [' '] }, { '2025-2029-2': ['错误学年'] }])
            expect(validGuide({ ...guide, notices })).toBe(false);
        for (const url of ['file:///tmp', 'https://njupt.edu.cn.invalid/', 'https://njupt.edu.cn@outside.invalid/'])
            expect(validGuide({ ...guide, registrar: { ...guide.registrar, url } })).toBe(false);
        expect(validGuide({ ...guide, bulletin: null })).toBe(false);
        expect(validGuide({ ...guide, Title: '重复标题' })).toBe(false);
        expect(validGuide({ ...guide, registrar: { ...guide.registrar, URL: 'https://example.org/' } })).toBe(false);
        expect(validGuide({ ...guide, title: '\ud800' })).toBe(false);
        expect(validGuide({ ...guide, title: '📅 考表' })).toBe(true);
        expect(validGuide({ ...guide, courses: [] })).toBe(false);
        expect(validGuide({ ...guide, short_courses: { 课程: null } })).toBe(false);
    });

    it('binds optional explanations to the same release as its notices, including withdrawal', () => {
        const input = { terms: SCHOOL_CALENDAR, guide };
        const current = academicYear({ ...input, help: { graph: '覆盖稿' } }, SCHOOL_YEAR);
        expect(validYear(current, DATA_RELEASE)).toBe(true);
        const removed = academicYear(input, SCHOOL_YEAR);
        expect(removed.help).toEqual({});
        expect(validYear(removed, DATA_RELEASE)).toBe(true);
        expect(validYear({ ...removed, guide: undefined }, DATA_RELEASE)).toBe(false);
        expect(validYear({ ...removed, help: { newTopic: '新功能' } }, DATA_RELEASE)).toBe(true);
        for (const help of [undefined, null, [], { Graph: '稿件' }, { graph: false }, { graph: '   ' }, { graph: '坏\u0085稿' }])
            expect(validYear({ ...current, help }, DATA_RELEASE)).toBe(false);
    });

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
