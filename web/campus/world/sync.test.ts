import { examVisit } from './exams';
import type { ExamRecord } from './data';
import golden from '../../../scripts/parity/golden.json';
import { readTasks, writeTasks } from './tasks';
import { beforeEach, expect, it } from 'vitest';
import { readPreferences, writePreferences } from './preferences';
import { mergeSettings, settingsOf, settingsTaken } from './sync';

const values = new Map<string, string>();
const localStorage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
Object.assign(globalThis, { localStorage, window: Object.assign(new EventTarget(), { localStorage }) });
beforeEach(() => values.clear());

it('migrates existing choices once, includes reminders, and never includes conversations or provider keys', () => {
    values.set('studev_prefs', JSON.stringify({ class: 'B240402', labs: { skip: ['lab-1'] }, examReminders: [], ai: { key: 'not-a-real-key' } }));
    const prefs = readPreferences();
    expect(settingsOf(prefs)).toEqual({ class: { value: 'B240402', modified: '1970-01-01T00:00:00.000Z' }, labs: { value: { skip: ['lab-1'] }, modified: '1970-01-01T00:00:00.000Z' }, examReminders: { value: [], modified: '1970-01-01T00:00:00.000Z' } });
    expect(readPreferences()).toEqual(prefs);
    expect(JSON.parse(values.get('studev_prefs')!)).toEqual(prefs);
});

it('adopts cloud changes without restamping, carries a clear, and keeps edits made while a request was in flight', () => {
    writePreferences(() => ({ class: 'B240402', labs: { skip: ['lab-1'] } }));
    const original = readPreferences();
    const cloudTime = '2099-01-01T00:00:00.000Z';
    const taken = settingsTaken(original, { class: { value: 'B240403', modified: cloudTime }, labs: { value: null, modified: cloudTime } });
    writePreferences(() => taken!, true);
    expect(readPreferences().class).toBe('B240403');
    expect(readPreferences().labs).toBeUndefined();
    expect(settingsOf(readPreferences()).labs).toEqual({ value: null, modified: cloudTime });
    expect(settingsTaken(readPreferences(), settingsOf(original))).toBeNull();
});

it('accepts the server winner for simultaneous choices and does nothing when it is already adopted', () => {
    const prefs = { class: 'B240402', modified: { class: '2026-11-13T00:00:00.000Z' } };
    const remote = { class: { value: 'B240403', modified: '2026-11-13T00:00:00.000Z' } };
    const taken = settingsTaken(prefs, remote)!;
    expect(taken.class).toBe('B240403');
    expect(settingsTaken(taken, remote)).toBeNull();
});


it('keeps memory and theme on the device, including when disabled or restored', () => {
    for (const memory of [{ on: true, text: 'local' }, { on: false, text: 'local' }, { on: true, text: '' }]) {
        writePreferences(() => ({ memory, appearance: 'dark' }));
        expect(readPreferences()).toMatchObject({ memory, appearance: 'dark' });
        expect(settingsOf(readPreferences())).toEqual({});
    }
});

it('keeps unowned data local and isolates offline accounts even across reloads', () => {
    const save = (title: string) => {
        writeTasks(() => [{ id: 'one', title, modified: '2026-12-15T00:00:00Z' }]);
        writePreferences(() => ({ memory: { on: true, text: title } }));
    };
    save('guest');
    values.set('studev_auth_user', JSON.stringify({ id: 'A' }));
    expect(readTasks()).toEqual([]);
    save('A');
    values.delete('studev_auth_user');
    expect(readTasks()[0]?.title).toBe('guest');
    values.set('studev_auth_user', JSON.stringify({ id: 'B' }));
    expect(readPreferences().memory).toBeUndefined();
    expect(readTasks()).toEqual([]);
    save('B');
    values.set('studev_auth_user', JSON.stringify({ id: 'A' }));
    expect(readTasks()[0]?.title).toBe('A');
    expect(readPreferences().memory?.text).toBe('A');
});

it('round trips every real publication id by term, source, class and owner', () => {
    const scope = '2026-2027-1:class:B240402';
    const history = golden.examHistory.classes[0]!.record.history;
    expect(history.length).toBeGreaterThan(1);
    for (const { id } of history) {
        writePreferences(() => ({ examVisits: { [scope]: { baseline: id, opened: id } } }));
        expect(readPreferences().examVisits?.[scope]?.opened).toBe(id);
        expect(readPreferences().examVisits?.['2026-2027-1:personal:B240402']).toBeUndefined();
        expect(settingsOf(readPreferences())).toEqual({});
    }
    values.set('studev_auth_user', JSON.stringify({ id: 'next' }));
    expect(readPreferences().examVisits).toBeUndefined();
});

it('compares history positions, distinguishes same-day updates and ignores unrelated publications', () => {
    const record = { history: [{ id: 'am' }, { id: 'pm' }, { id: 'later' }], changes: [{ version: 'pm' }] } as ExamRecord;
    expect(examVisit(record).fresh).toBe(false);
    expect(examVisit(record, { baseline: 'am' }).fresh).toBe(true);
    expect(examVisit(record, { baseline: 'am', opened: 'pm' }).fresh).toBe(false);
    expect(examVisit(record, { baseline: 'gone' }).truncated).toBe(true);
});
it('merges independent morning plans even if the latest edit belongs to a different semester', () => {
    const first = '2026-2027-1', second = '2026-2027-2';
    const a = { days: ['2026-11-11'], adjust: 0, modified: '2026-12-01T12:00:00.000Z' };
    const b = { days: ['2027-02-22'], adjust: 1, modified: '2026-12-15T12:00:00.000Z' };
    const old = { run: { value: { ...a, term: first }, modified: a.modified } };
    const phone = { run: { value: { [first]: { ...a, days: [], modified: '2026-11-01T00:00:00.000Z' }, [second]: b }, modified: b.modified } };
    const merged = { run: { value: { [first]: a, [second]: b }, modified: b.modified } };
    expect(mergeSettings(old, phone)).toEqual(merged);
    expect(mergeSettings(phone, old)).toEqual(merged);
    expect(mergeSettings(merged, phone)).toEqual(merged);
});
