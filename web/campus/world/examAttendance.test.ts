import { describe, expect, it } from 'vitest';
import type { Exam } from '@/world/facts';
import { examAgenda } from './exams';
import { classExam, examAttendance } from './examAttendance';

const exam = (id: string, code: string | null): Exam => ({
    id, course: { code, name: id }, date: '2026-12-26', start: '10:25', end: '12:15',
    location: '教2-403', campus: '仙林', teacher: null, classes: ['B240402'], room: null,
    students: null, note: null, source: 'a.xlsx',
});
const a = exam('a', 'X1'), b = exam('b', 'X2'), c = exam('c', null);
const exams = [a, b, c];
const choices = { [classExam(a)]: false, [classExam(b)]: true };

describe('which exams someone attends', () => {
    it('moves a sitting to finished at its printed end, without waiting for midnight', () => {
        expect(examAgenda([a], { date: a.date, min: 734 }).upcoming).toEqual([a]);
        expect(examAgenda([a], { date: a.date, min: 735 }).ended).toEqual([a]);
    });
    it('keeps every exam the class is named on, whatever the timetable says', () => {
        expect(examAttendance(exams, {}).attending).toEqual(exams);
    });
    it('takes away only what one took away, and keeps it to restore', () => {
        expect(examAttendance(exams, choices)).toEqual({ attending: [b, c], skipped: [a] });
    });
    it('recognizes a renumbered row, but never suppresses a change of end time or room', () => {
        const same = { ...a, id: 'renumbered', source: 'b.xlsx', location: '教2 － 403' };
        const changed = [{ ...a, end: '12:20' }, { ...a, location: '教3-401' }];
        expect(examAttendance([same, ...changed], choices)).toEqual({ attending: changed, skipped: [same] });
    });
    it('cannot let a class choice override personal attendance for the same sitting', () => {
        const mine = { ...a, id: 'personal/exam/abc' };
        expect(examAttendance([mine], choices).attending).toEqual([mine]);
        expect(examAttendance([{ ...mine, skipped: true }], {}).attending).toEqual([]);
    });
});
