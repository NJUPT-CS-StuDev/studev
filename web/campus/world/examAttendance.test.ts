import { describe, expect, it } from 'vitest';
import type { Exam } from '@/world/facts';
import { examAgenda } from './exams';
import { attendingExams, skippedExams } from './examAttendance';

const exam = (id: string, code: string | null) => ({ id, course: { code, name: id } }) as Exam;
const exams = [exam('a', 'X1'), exam('b', 'X2'), exam('c', null)];
const ids = (list: Exam[]) => list.map(item => item.id);

describe('which exams someone attends', () => {
    it('moves a sitting to finished at its printed end, without waiting for midnight', () => {
        const date = '2026-12-26';
        const sitting = { ...exams[0]!, date, start: '10:25', end: '12:15' };
        expect(examAgenda([sitting], { date, min: 734 }).upcoming).toEqual([sitting]);
        expect(examAgenda([sitting], { date, min: 735 }).ended).toEqual([sitting]);
    });
    it('keeps every exam the class is named on, whatever the timetable says', () => {
        expect(ids(attendingExams(exams, {}))).toEqual(['a', 'b', 'c']);
    });
    it('takes away only what one took away, and keeps it to restore', () => {
        expect(ids(attendingExams(exams, { a: false, b: true }))).toEqual(['b', 'c']);
        expect(ids(skippedExams(exams, { a: false, b: true }))).toEqual(['a']);
    });
    it('keeps an exclusion when the school changes the time or room of that exam', () => {
        expect(attendingExams([{ ...exams[0]!, start: '09:00', room: '教3-401' }], { a: false }).length).toBe(0);
    });
});
