import { guide } from './config';
import { describe, expect, it } from 'vitest';
import golden from '../../../scripts/parity/golden.json';
import { eventsOn, holidayMap, type Timeline } from './events';
import { readExams, readTimeline, schedulingTool, taskProposal, toolArguments, confirmTasks, type TaskProposal } from './tools';
import type { Exam, TeachingMeeting, Lab, TeachingPeriod, TeachingTerm } from './facts';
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
    it('distinguishes the end of a sitting from the completion of a personal task', () => {
        const exam = golden.labs.exam as unknown as Exam;
        const scheduled = { ...line, exams: [exam] };
        for (const [date, min, ended] of [['2026-09-18', 1439, false], ['2026-09-19', 734, false],
            ['2026-09-19', 735, true], ['2026-09-20', 0, true]] as const) {
            const [result] = readExams(scheduled, { date, min }).exams;
            expect(result).toMatchObject({ date: '2026-09-19', ended });
            expect(result).not.toHaveProperty('done');
        }
        for (const done of [undefined, '2026-11-09T03:16:00.000Z']) {
            const [day, , , , last] = readTimeline({ ...line, tasks: [{ ...line.tasks[0]!, done }] }, '2026-11-09', '2026-11-13');
            expect(day!.events.find(item => item.task === 'report')).toMatchObject({ done: !!done });
            expect(day!.events.filter(item => !item.task).every(item => !('done' in item))).toBe(true);
            expect(last!.due[0]).toMatchObject({ task: 'report', done: !!done });
        }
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
    it('requires only saved tasks, not classes or term dates, to propose a personal task', () => {
        const idea = taskProposal(toolArguments('propose_task', { title: '复习计网' }), []);
        expect(idea).toEqual({ task: { title: '复习计网' } });
        expect(() => taskProposal({ id: 'gone', title: '实验报告' }, [{ ...line.tasks[0]!, id: 'gone', deleted: true }])).toThrow();
    });
    it('shows what will change and checks the selection before applying any draft', () => {
        const original = { ...line.tasks[0]!, note: '确认要求', done: '2026-12-14T01:00:00Z' };
        const edit = taskProposal({ id: original.id, title: '交报告', done: false, note: '' }, [original]);
        const addition = taskProposal({ title: '复习计网' }, [original]);
        expect(edit.changes).toEqual({ done: false, note: true, title: original.title });
        let assigned = 0;
        const plan = (items: TaskProposal[], current = [original]) => confirmTasks(items, current, () => 'new' + ++assigned, 'later');
        expect(() => plan([addition, edit], [])).toThrow('删除');
        expect(() => plan([addition, edit], [{ ...original, modified: 'later' }])).toThrow('修改');
        expect(() => plan([addition, edit, edit])).toThrow('只选一份');
        expect(assigned).toBe(0);
        const [saved, reopened] = plan([addition, edit]);
        expect(saved).toEqual({ title: '复习计网', id: 'new1' });
        expect(reopened).toMatchObject({ id: original.id, title: '交报告', due: original.due });
        expect(reopened?.note).toBeUndefined();
        expect(reopened?.done).toBeUndefined();
        const finish = taskProposal({ title: '实验报告', done: true, note: '已交' }, []);
        expect(finish.changes).toEqual({ done: true, note: true });
        expect(plan([finish])[0]?.done).toBe('later');
        const same = taskProposal({ id: original.id, title: original.title, done: true }, [original]);
        expect(same.task.done).toBe(original.done);
        expect(same.changes).toBeUndefined();
    });
    it('only proposes a move, retaining independent deadline and reminders', () => {
        const before = JSON.stringify(line.tasks), proposal = taskProposal(toolArguments('propose_task', { id: 'report', title: '报告', date: '2026-11-12', start: 1410, end: 1440 }), line.tasks);
        expect(JSON.stringify(line.tasks)).toBe(before);
        expect(proposal).toMatchObject({ id: 'report', expected: 'm', task: { date: '2026-11-12', start: 1410, end: 1440, due: line.tasks[0]!.due } });
        expect(() => taskProposal({ id: 'invented', title: 'x' }, line.tasks)).toThrow();
        expect(() => taskProposal({ title: 'x', date: '2026-11-12' }, line.tasks)).toThrow();
        expect(taskProposal({ title: '新任务', due_date: '2026-11-13' }, line.tasks)).toEqual({ task: { title: '新任务', due: { date: '2026-11-13' } } });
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
