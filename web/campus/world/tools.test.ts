import { guide } from './edition';
import { describe, expect, it } from 'vitest';
import golden from '../../../scripts/parity/golden.json';
import { eventsOn, holidayMap, type Timeline } from './events';
import { readExams, readTimeline, schedulingTool, taskProposal, toolArguments } from './tools';
import type { TeachingMeeting, Lab, TeachingPeriod, TeachingTerm } from './facts';
import type { CalendarTerm } from './data';

const line: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings: golden.labs.meetings as unknown as TeachingMeeting[], labs: golden.labs.labs as unknown as Lab[], exams: [], holidays: holidayMap(golden.calendar as CalendarTerm[]), tasks: [{ id: 'report', title: '报告', date: '2026-11-09', start: 600, end: 660, due: { date: '2026-11-13', time: 1439, remind: [60] }, modified: 'm' }], run: null };
describe('tools over released facts and local choices', () => {
    it('never infers personal absence from an empty class reference', () => {
        const result = readExams(line);
        expect(result.exams).toHaveLength(0);
        expect(result.note).toBe(guide.assistant);
        expect(result.verify).toBe(guide.registrar.url);
        expect(result.notice).toEqual(guide.notices[line.term.term] ?? []);
    });
    it('keeps coincident labs and separates a planned task from its deadline', () => {
        const days = readTimeline(line, '2026-11-09', '2026-11-13');
        expect(days[0]!.day).toBe('11月9日 周一');
        expect(days[0]!.events.filter(event => event.kind === '实验' && event.time.startsWith('09:50'))).toHaveLength(2);
        expect(days[0]!.events.find(event => event.task === 'report')!.time).toBe('10:00–11:00');
        expect(days.at(-1)!.due[0]).toMatchObject({ task: 'report', when: '11月13日 周五 23:59' });
        // What the model reads is said as people say it, never in the words of the code.
        expect(JSON.stringify(days)).not.toMatch(/"(prefer|must|allow|layer)"/);
    });
    it('only proposes a move, retaining independent deadline and reminders', () => {
        const before = JSON.stringify(line.tasks), proposal = taskProposal(toolArguments('propose_task', { id: 'report', title: '报告', date: '2026-11-12', start: 1410, end: 1440 }), line);
        expect(JSON.stringify(line.tasks)).toBe(before);
        expect(proposal).toMatchObject({ id: 'report', expected: 'm', task: { date: '2026-11-12', start: 1410, end: 1440, due: line.tasks[0]!.due } });
        expect(() => taskProposal({ id: 'invented', title: 'x' }, line)).toThrow();
        expect(() => taskProposal({ title: 'x', date: '2026-11-12' }, line)).toThrow();
        expect(taskProposal({ title: '新任务', due_date: '2026-11-13' }, line)).toEqual({ task: { title: '新任务', due: { date: '2026-11-13' } } });
    });
    it('validates model arguments and uses actual planning rules', () => {
        for (const args of [{ from: '2026-11-09', to: '2026-11-09', minutes: -1 }, { from: '2026-11-09', to: '2026-11-09', minutes: 60, deleteAll: true }]) expect(() => toolArguments('suggest_slots', args)).toThrow();
        expect(() => readTimeline(line, '2026-02-30', '2026-03-01')).toThrow();
        expect(() => readTimeline(line, '2026-11-09', '2026-12-30')).toThrow();
        const slots = schedulingTool(line, { from: '2026-11-09', to: '2026-11-09', minutes: 60, task_id: 'report' }, { date: '2026-11-09', min: 480 });
        expect(slots.length).toBeGreaterThan(0);
        // The task being moved does not stand in its own way.
        for (const slot of slots) expect(slot.overlaps).toBe(eventsOn(line, slot.date).filter(event => !event.task && event.avoid !== 'allow' && event.start < slot.end && slot.start < event.end).length);
        expect(slots[0]!.day).toBe('11月9日 周一'); expect(slots[0]!.time).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
    });
});
