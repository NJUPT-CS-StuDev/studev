import { arrange, visibleLine } from './layers';
import { describe, expect, it } from 'vitest';
import golden from '../../../scripts/parity/golden.json';
import type { Lab, TeachingMeeting, TeachingPeriod, TeachingTerm } from './facts';
import { weekAxis, weekFrame } from './week';
import { eventsOn, dueOn, holidayMap, layers, type Timeline } from './events';
import { attendingLabs, labCourseKey, personalLabs } from '@/world/labs';
import { courseIdentity } from '@/world/courses';
import { availableSlots } from './planning';
import { changePreference, eventPreference, preferenceKey } from './schedule';
import { reminderAt, type Task } from './tasks';
import { readFileSync } from 'node:fs';
import { localRequest } from './localRequest';
import { calendarRequest, taskEntries } from '@/timetable/model/calendar';
import type { CalendarTerm } from './data';

const meetings = golden.labs.meetings as unknown as TeachingMeeting[];
const labs = golden.labs.labs as unknown as Lab[];
const line: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings, labs, exams: [], holidays: holidayMap(golden.calendar as CalendarTerm[]), run: null, tasks: [] };

describe('independent attendance, deadlines and planning', () => {
    it('keeps all three Linux labs when the theory class is hidden, and still permits an independent skip', () => {
        const linux = labs.filter(lab => /linux/i.test(lab.course.name));
        expect(linux).toHaveLength(3);
        const kept = meetings.filter(meeting => !/linux/i.test(meeting.course.name));
        const personal = personalLabs(labs, [], []);
        expect(personal.filter(lab => linux.some(other => other.id === lab.id))).toHaveLength(3);
        expect(eventsOn({ ...line, meetings: kept, labs: personal }, linux[0]!.date).some(event => event.meeting && /linux/i.test(event.meeting.course.name))).toBe(false);
        expect(attendingLabs(personal, { skip: [linux[0]!.id] }).filter(lab => /linux/i.test(lab.course.name))).toHaveLength(2);
        expect(attendingLabs(personal, { drop: [labCourseKey(linux[0]!)] }).filter(lab => /linux/i.test(lab.course.name))).toHaveLength(0);
    });
    it('moves execution without moving the deadline, and emits a separate transparent calendar marker', () => {
        const task: Task = { id: 'report', title: '写报告', date: '2026-11-11', start: 840, end: 900, due: { date: '2026-11-13', time: 1439, remind: [60] }, modified: 'm' };
        const moved: Task = { ...task, date: '2026-11-12', start: 600, end: 660 };
        expect(moved.due).toEqual(task.due);
        const personal = { ...line, tasks: [moved] };
        expect(eventsOn(personal, '2026-11-12').find(event => event.task)?.start).toBe(600);
        expect(eventsOn(personal, '2026-11-13').some(event => event.task)).toBe(false);
        expect(dueOn(personal, '2026-11-13').map(task => task.id)).toEqual(['report']);
        expect(reminderAt(moved, 60, 'due')).toEqual({ date: '2026-11-13', min: 1379 });
        const visible = visibleLine(personal, ['task']);
        expect(dueOn(visible, '2026-11-13')).toEqual([]);
        expect(eventsOn(visible, '2026-11-12').some(e => e.task)).toBe(false);
        expect(visibleLine(personal, [])).toBe(personal);
        const reader = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('core/target/wasm32-unknown-unknown/release/studev_core.wasm')));
        const { text: file } = localRequest(reader, calendarRequest('任务', taskEntries(personal), new Date('2026-11-12T00:00:00Z'))) as { text: string };
        expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(2);
        expect(file).toContain('TRANSP:TRANSPARENT');
        expect(file).toContain('SUMMARY:截止 · 写报告');
    });
    it('blocks must-avoid, penalizes prefer-avoid and permits allowed overlap on the real two-lab morning', () => {
        const date = '2026-11-09', now = { date, min: 480 };
        const events = eventsOn(line, date);
        expect(events.filter(event => event.lab && event.start === 590)).toHaveLength(2);
        const request = { from: date, to: date, earliest: 590, latest: 685, minutes: 30 };
        const slots = (avoid: 'must' | 'prefer' | 'allow') => availableSlots({ ...line, preferences: Object.fromEntries(events.map(event => [preferenceKey(event, line.term.term), { avoid }])) }, request, now);
        expect(slots('must')).toEqual([]);
        expect(slots('prefer')[0]!.penalty).toBeGreaterThan(0);
        expect(slots('allow')[0]!.penalty).toBe(0);
    });
    it('switches between direct overlaps and preserves the whole week when only Sunday has a deadline', () => {
        const date = '2026-11-09';
        const events = eventsOn(line, date);
        const selected = events.find(item => item.lab && item.start === 590)!;
        const peers = arrange(events, undefined, selected).peers;
        const direct = events.filter(e => e.start < selected.end && selected.start < e.end);
        expect(peers.length).toBeGreaterThan(1);
        expect(new Set(peers)).toEqual(new Set(direct));
        expect(arrange(events, ['class'], selected).peers).toEqual([]);
        expect(weekFrame([], 1 << 6, false).columns).toBe(7);
        const y = weekAxis(line.periods);
        expect(y(0)).toBe(0);
        expect(y(1440)).toBe(1);
        for (let t = 1; t <= 1440; t++) expect(y(t)).toBeGreaterThan(y(t - 1));
    });
    it('restores a course rule immediately on a pinned exception and keeps pinning local to the sitting', () => {
        const lab = eventsOn(line, '2026-11-09').find(event => event.lab && event.start === 590)!;
        const term = line.term.term;
        let saved = changePreference(lab, term, {}, { avoid: 'must', series: true });
        saved = changePreference(lab, term, saved, { layer: 117 });
        saved = changePreference(lab, term, saved, { avoid: 'allow', series: false });
        expect(eventPreference(lab, term, saved)).toEqual({ layer: 117, avoid: 'allow' });
        saved = changePreference(lab, term, saved, { avoid: undefined, series: false });
        expect(eventPreference(lab, term, saved)).toEqual({ layer: 117, avoid: 'must' });
        saved = changePreference(lab, term, saved, { layer: undefined });
        expect(eventPreference(lab, term, saved)).toEqual({ layer: 0, avoid: 'must' });
        expect(changePreference(lab, term, saved, { avoid: undefined, series: true })).toEqual({});
    });
    it('changes only the picture when a single lab is brought to front', () => {
        const date = '2026-11-09', events = eventsOn(line, date), lab = events.find(event => event.lab && event.start === 590)!;
        const visual = { ...line, preferences: { [preferenceKey(lab, line.term.term)]: { layer: 99 } } };
        expect(eventsOn(visual, date).map(event => event.id).sort()).toEqual(events.map(event => event.id).sort());
        expect(layers(eventsOn(visual, date)).at(-1)!.event.id).toBe(lab.id);
        const request = { from: date, to: date, earliest: 590, latest: 685, minutes: 30 };
        expect(availableSlots(visual, request, { date, min: 480 })).toEqual(availableSlots(line, request, { date, min: 480 }));
    });
    it('preserves a personal alias including brackets without changing lab identity or attendance', () => {
        const meeting = meetings.find(meeting => /linux/i.test(meeting.course.name))!;
        const lab = labs.find(lab => /linux/i.test(lab.course.name))!;
        const named = { ...line, names: { [courseIdentity(meeting)]: 'Linux（王老师）' } };
        const event = eventsOn(named, lab.date).find(event => event.id === lab.id)!;
        expect(event.name).toBe('Linux（王老师）');
        expect(event.lab!.course.name).toBe(lab.course.name);
        expect(labCourseKey(event.lab!)).toBe(labCourseKey(lab));
        const hidden = { ...named, courseMeetings: meetings, meetings: meetings.filter(item => courseIdentity(item) !== courseIdentity(meeting)) };
        expect(eventsOn(hidden, lab.date).find(event => event.id === lab.id)!.name).toBe('Linux（王老师）');
    });
    it('keeps midnight and late-night work inside the week frame', () => {
        const personal = { ...line, tasks: [
            { id: 'early', title: '早起', date: '2026-11-13', start: 0, end: 30, modified: 'm' },
            { id: 'late', title: '晚间复习', date: '2026-11-13', start: 1410, modified: 'm' },
        ] };
        const events = eventsOn(personal, '2026-11-13');
        expect(weekFrame(events, 0, true).bounds).toEqual([0, 1440]);
        expect(events.filter(event => event.task).every(event => event.start >= weekFrame(events, 0, true).bounds[0] && event.end <= weekFrame(events, 0, true).bounds[1])).toBe(true);
    });
});
