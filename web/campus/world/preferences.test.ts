import { beforeEach, describe, expect, it } from 'vitest';
import { readPreferences, timetableEdits, updateTimetableEdits, writePreferences, updateRun, updateExamAttendance, examAttendanceScope } from './preferences';

// A browser-like window with storage, enough for this module.
const store = new Map<string, string>();
const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => store.clear(),
};
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { localStorage }) });

describe('preferences', () => {
    beforeEach(() => localStorage.clear());

    it('keeps a hidden kind in place after a fresh read and an order reset', () => {
        writePreferences(current => ({ ...current, layers: ['lab','task','run','class','exam'], hiddenLayers: ['task'] }));
        expect(readPreferences().layers?.[1]).toBe('task');
        expect(readPreferences().hiddenLayers).toEqual(['task']);
        writePreferences(({ layers: _, ...rest }) => rest);
        expect(readPreferences().hiddenLayers).toEqual(['task']);
        writePreferences(({ hiddenLayers: _, ...rest }) => rest);
        expect(readPreferences().hiddenLayers).toBeUndefined();
    });

    it('keeps timetable edits per term and drops malformed values', () => {
        updateTimetableEdits('2026-2027-1', edits => ({ ...edits, added: [...edits.added, 'x', 'x'] }));
        updateTimetableEdits('2026-2027-1', edits => ({ ...edits, hidden: ['y'] }));
        const prefs = readPreferences();
        expect(timetableEdits(prefs, '2026-2027-1')).toEqual({ hidden: ['y'], added: ['x'] });
        expect(timetableEdits(prefs, '2026-2027-2')).toEqual({ hidden: [], added: [] });
        localStorage.setItem('studev_prefs', JSON.stringify({ class: 'not a class', timetable: { bad: { added: ['z'] } } }));
        expect(readPreferences()).toEqual({});
    });

    it('accepts class names with a direction suffix', () => {
        writePreferences(current => ({ ...current, class: 'Q230101(TG)' }));
        expect(readPreferences().class).toBe('Q230101(TG)');
    });
    it('saves attendance immediately, isolates class and term, and preserves explicit restoration', () => {
        updateExamAttendance('2025-2026-2', 'b240402', { 'exam-1': false });
        updateExamAttendance('2025-2026-2', 'B240403', { 'exam-1': true });
        expect(readPreferences().examAttendance?.[examAttendanceScope('2025-2026-2', 'B240402')]).toEqual({ 'exam-1': false });
        expect(readPreferences().examAttendance?.[examAttendanceScope('2026-2027-1', 'B240402')]).toBeUndefined();
        updateExamAttendance('2025-2026-2', 'B240402', { 'exam-1': true });
        expect(readPreferences().examAttendance?.['2025-2026-2:B240402']).toEqual({ 'exam-1': true });
        expect(readPreferences().examAttendance?.['2025-2026-2:B240403']).toEqual({ 'exam-1': true });
    });
    it('preserves out-of-range mornings when narrowing a plan and editing the other semester', () => {
        const fall = '2026-2027-1', spring = '2026-2027-2';
        const rule = { required: 30, start: '2026-09-01', end: '2026-12-31', time: ['06:35', '07:20'] as [string, string],
            bonus: [], fail_score: null, source: '', xianlin: null };
        updateRun(fall, rule, { days: ['2026-09-04', '2026-10-21', '2026-12-24'], adjust: 2 });
        const october = { ...rule, start: '2026-10-01', end: '2026-10-31' };
        updateRun(fall, october, { days: ['2026-10-23'] });
        const narrow = readPreferences().run![fall]!;
        expect(narrow.days).toEqual(['2026-09-04', '2026-10-23', '2026-12-24']);
        updateRun(spring, { ...rule, start: '2027-02-22', end: '2027-07-04' }, { days: ['2027-03-01'] });
        expect(readPreferences().run![fall]).toEqual(narrow);
        updateRun(fall, rule, { on: false });
        expect(readPreferences().run![fall]).toMatchObject({ days: narrow.days, adjust: 2, on: false, window: { start: rule.start, end: rule.end } });
        expect(readPreferences().run![spring]).toMatchObject({ days: ['2027-03-01'], adjust: 0, on: true });
    });
    it('keeps 早锻炼 mornings as a sorted list of dates', () => {
        localStorage.setItem('studev_prefs', JSON.stringify({ run: { days: ['2026-11-09', '2026-09-08', 'bad', '2026-09-08'], adjust: 2 } }));
        expect(readPreferences().run?.['2026-2027-1']).toEqual({ days: ['2026-09-08', '2026-11-09'], adjust: 2 });
    });
});
