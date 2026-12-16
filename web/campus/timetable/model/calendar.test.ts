import { readFileSync } from 'node:fs';
import { localRequest } from '@/world/localRequest';
import { addDays } from '@/world/time';
import { describe, expect, it } from 'vitest';
import type { Exam, TeachingMeeting, TeachingPeriod, TeachingTerm } from '@/world/facts';
import type { Timeline } from '@/world/events';
import type { CalendarTerm } from '@/world/data';
import { calendarRequest, daysOffEntries, examEntries, lessonEntries } from './calendar';

const reader = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('core/target/wasm32-unknown-unknown/release/studev_core.wasm')));
const calendarFile = (...params: Parameters<typeof calendarRequest>) => (localRequest(reader, calendarRequest(...params)) as { text: string }).text;

const term = { term: '2026-2027-1', weeks: [1, 2, 3, 4, 5].map(week => ({ week, start: addDays('2026-08-31', (week - 1) * 7), end: addDays('2026-08-31', week * 7 - 1) })) } as TeachingTerm;
const periods = [{ period: 1, start: '08:00', end: '08:45' }, { period: 2, start: '08:50', end: '09:35' }] as TeachingPeriod[];
const meeting = { id: 'm', teaching_class: { id: 'group' }, weekday: 2, periods: [1, 2], weeks: [1, 2, 4, 5], course: { code: 'X', name: '操作系统基础' }, room: '仙林/教4-309', location: null, teachers: [{ name: '某老师' }] } as unknown as TeachingMeeting;
const line: Timeline = { term, periods, meetings: [meeting], labs: [], exams: [], holidays: new Map([['2026-09-29', '国庆']]), tasks: [], run: null };

describe('the timeline as a calendar', () => {
    it('writes a lesson as one weekly series that skips its off weeks and holidays', () => {
        const file = calendarFile('t', lessonEntries(line), new Date('2026-11-08T00:00:00Z'));
        expect(file).toContain('DTSTART;TZID=Asia/Shanghai:20260901T080000');
        expect(file).toContain('RRULE:FREQ=WEEKLY;UNTIL=20260922T013500Z');
        expect(file).not.toContain('20260929');
        expect(file).toContain('EXDATE;TZID=Asia/Shanghai:20260915T080000');
        expect(file).toContain('LOCATION:教4-309');
    });
    it('reminds of an exam the evening before at eight and keeps every line within 75 octets', () => {
        const exam = { id: 'e', course: { code: 'X', name: '毛泽东思想和中国特色社会主义理论体系概论' }, date: '2026-11-11', start: '13:30', end: '15:20', room: '仙林/教2-519', location: '教2-519', teacher: '甲、乙、丙、丁', students: 81 } as Exam;
        const file = calendarFile('t', examEntries([exam], ['eve', 'hour']), new Date('2026-11-08T00:00:00Z'));
        expect(file).toContain('TRIGGER:-PT1050M');
        expect(file).toContain('TRIGGER:-PT60M');
        for (const row of file.split('\r\n')) expect(new TextEncoder().encode(row).length).toBeLessThanOrEqual(75);
    });
    it('keeps the printed time and flags an unverified sitting in the calendar and its alarm', () => {
        const exam = { id: 'local', course: { code: 'X', name: '离散数学' }, date: '2026-11-11', start: '13:30', end: '15:20',
            classes: [], room: null, campus: '仙林', location: '教2-519', teacher: null, students: null, source: 'personal',
            note: '请核对教务系统', review: { reason: 'different', revision: 'personal/review/a', count: 0, sessions: [] } } satisfies Exam;
        const file = calendarFile('t', examEntries([exam], ['hour']), new Date('2026-11-08T00:00:00Z'));
        expect(file).toContain('DTSTART;TZID=Asia/Shanghai:20261111T133000');
        expect(file).toContain('SUMMARY:待核对 · 考试 · 离散数学');
        expect(file).toContain('DESCRIPTION:请核对教务系统');
        expect(file).toContain('DESCRIPTION:待核对 · 考试 · 离散数学');
    });
    it('marks the days without lessons inside the term, and nothing in the break', () => {
        const terms = [{ number: 1, start: '2026-08-31', end: '2027-01-15', weeks: 20, break: { name: '寒假', start: '2027-01-16', end: '2027-02-21' },
            holidays: [{ name: '国庆节', start: '2026-10-01', end: '2026-10-01' }, { name: '春节', start: '2027-02-06', end: '2027-02-06' }],
            events: [{ name: '运动会', start: '2026-10-23', end: '2026-10-24' }] }] as CalendarTerm[];
        const file = calendarFile('t', daysOffEntries(terms), new Date('2026-11-08T00:00:00Z'));
        expect(file).toContain('SUMMARY:国庆节 · 不上课');
        expect(file).toContain('DTSTART;VALUE=DATE:20261023\r\nDTEND;VALUE=DATE:20261025');
        expect(file).not.toContain('春节');
        expect(file).not.toContain('寒假');
    });
});
