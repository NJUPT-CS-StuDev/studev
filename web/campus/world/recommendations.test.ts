import { describe, expect, it } from 'vitest';
import { distance, momentAt, recommendations } from './recommendations';
import { openingStatus } from './hours';
import { campusTime } from './time';
import type { Place } from './space';

const time = (hour: number, minute = 0, day = 5) => ({ hour, minute, day });
const hours = (start: string, end: string): NonNullable<Place['hours']> => ({ week: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i + 1), [[start, end]]])) });
const place = (name: string, category: string, schedule?: Place['hours'], campus = '仙林'): Place => ({ id: `${campus}/${name}`, kind: 'building', parent: campus, names: [name], centre: [118.926, 32.114], sources: ['fixture'], routing: { type: 'target', id: `${campus}/${name}` }, category, hours: schedule });
const ids = (rows: { place: Place }[]) => rows.map(row => row.place.names[0]);

describe('home policy', () => {
    it('opening boundaries, closing threshold and unknown hours', () => {
        const schedule = hours('08:00', '22:00');
        for (const [h, m, state] of [[7, 59, 'closed'], [8, 0, 'open'], [21, 29, 'open'], [21, 30, 'closing'], [22, 0, 'closed']] as const) expect(openingStatus(schedule, time(h, m)).state).toBe(state);
        expect(openingStatus(undefined, time(12))).toEqual({ state: 'unknown', today: '' });
    });
    it('overnight Sunday, breaks, continuous windows and 24 hours', () => {
        const sunday = { week: { '7': [['22:00', '02:00'] as [string, string]] } };
        expect(openingStatus(sunday, time(1, 50, 1)).state).toBe('closing');
        expect(openingStatus(sunday, time(2, 0, 1)).state).toBe('closed');
        expect(openingStatus({ week: { '5': [['08:00', '12:00'], ['13:30', '17:00']] } }, time(12, 30)).state).toBe('closed');
        expect(openingStatus(hours('00:00', '24:00'), time(23, 59)).state).toBe('open');
        expect(openingStatus({ week: { '5': [['08:00', '12:00'], ['12:00', '17:00']] } }, time(11, 55))).toMatchObject({ state: 'open', closesAt: '17:00' });
    });
    // Nearest first from a point on the campus, as the map passes the campus's middle when one's own place is unknown.
    const middle: [number, number] = [118.926, 32.114];
    it('changes candidates by time, never recommends closed food, category includes closed', () => {
        const items = [place('class', '教学楼'), place('library', '图书馆', hours('08:00', '22:00')), place('canteen', '食堂', hours('07:00', '21:00')), place('closed', '食堂', hours('17:00', '21:00')), place('dorm', '宿舍'), place('store', '超市便利', hours('00:00', '24:00')), place('outside', '食堂', hours('00:00', '24:00'), '周边')];
        expect(ids(recommendations(items, time(7), middle))[0]).toBe('class');
        expect(ids(recommendations(items, time(12), middle))[0]).toBe('canteen');
        expect(ids(recommendations(items, time(12), middle))).not.toContain('closed');
        expect(ids(recommendations(items, time(12), middle))).not.toContain('outside');
        expect(ids(recommendations(items, time(20), middle))[0]).toBe('library');
        expect(new Set(ids(recommendations(items, time(23), middle)))).toEqual(new Set(['dorm', 'store']));
        expect(recommendations(items, time(12), middle, '食堂')).toHaveLength(3);
    });
    it('measures from the point given and caps each featured category at three', () => {
        const p = place('near', '教学楼');
        expect(recommendations([p], time(8), p.centre!)[0]!.distance).toBeCloseTo(0);
        expect(recommendations([p], time(8), [118.93, 32.12])[0]!.distance).toBeGreaterThan(0);
        expect(distance([0, 0], [0, 0])).toBe(0);
        expect(ids(recommendations(['d', 'c', 'b', 'a'].map(id => place(id, '教学楼')), time(8), middle))).toEqual(['a', 'b', 'c']);
    });
    it('uses campus timezone and tests moment boundaries', () => {
        expect(campusTime(new Date('2026-10-30T23:40:00Z'))).toEqual(time(7, 40, 6));
        expect([4, 5, 10, 11, 13, 14, 16, 17, 18, 19, 21, 22].map(h => momentAt(h)[0])).toEqual(['宿舍', '教学楼', '教学楼', '食堂', '食堂', '教学楼', '教学楼', '食堂', '食堂', '图书馆', '图书馆', '宿舍']);
    });
});
