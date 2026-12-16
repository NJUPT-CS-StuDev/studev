import { describe, expect, it } from 'vitest';
import { taskIdeas } from '@/world/suggestions';
import { localRequest } from '@/world/localRequest';
import { readFileSync } from 'node:fs';
import golden from './golden.json';
import { courseIdentity } from '@/world/courses';
import { courseTones, timelineTones } from '@/timetable/model/courseColors';
import { attendingLabs, personalLabs } from '@/world/labs';
import { offWeekLessons } from '@/timetable/model/weekPattern';
import { parseQuickTask, reminderAt, taskGroup, taskOrder, type Task } from '@/world/tasks';
import { dueOn } from '@/world/events';
import { glanceDay, glanceDue, glanceExams, glanceNextChange, glanceTerm, glanceWeek } from '@/world/glance';
import { affected, finish } from '@/world/plan';
import { examAttendance } from '@/world/examAttendance';
import { clusters, eventsOn, holidayMap, lastLesson, layers, nextEvent, overlapping, planRuns, runTally, weekShown, type EventKind, type Timeline } from '@/world/events';
import { courseName, courseShort, roomLabel } from '@/world/names';
import { makeRoomReader } from '@/world/rooms';
import { chatGroups, titleOf } from '@/ai/chats';
import { initialModified } from '../../server/contract/merge.mjs';
import { mergeSettings, settingsOf, settingsTaken } from '@/world/sync';
import type { Preferences } from '@/world/preferences';
import { append as threadAppend, choose as threadChoose, emptyThread, lineage, path as threadPath, siblings, tip, type Thread } from '@/ai/thread';
import type { CalendarTerm, MorningRun } from '@/world/data';
import type { Exam, ExamChange, Lab, RoomDay, TeachingMeeting, TeachingPeriod, TeachingTerm } from '@/world/facts';
import { momentNow } from '@/world/time';
import { changeLines, examHistory, historyGroups, examImpact, examTime, examVersionSeen, examVersionTime } from '@/world/exams';
import type { ExamRecord } from '@/world/data';

const holidays = holidayMap(golden.calendar as CalendarTerm[]);
const line: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings: golden.schedules[0]!.meetings as unknown as TeachingMeeting[], labs: [], exams: [], holidays, tasks: [], run: { rule: golden.run as unknown as MorningRun, days: golden.runDays as string[], adjust: 5 } };
const brief = (event: ReturnType<typeof eventsOn>[number]) => ({ kind: event.kind, name: event.name, short: event.short, start: event.start, end: event.end, room: event.room });

describe('the shared web / Android real-data contract', () => {
    it('projects all class exam versions, including unaffected updates and honestly dated historical publications', () => {
        for (const item of golden.examHistory.times) expect(examTime(item.value)).toBe(item.text);
        for (const item of golden.examHistory.comparisons) expect(changeLines(item.change as ExamChange)).toEqual(item.lines);
        for (const item of golden.examHistory.classes) {
            const record = item.record as ExamRecord;
            expect(historyGroups(examHistory(record)).map(group => group.map(v => v.id))).toEqual(item.groups);
            expect(examHistory(record).map(version => ({ id: version.id, time: examVersionTime(version), seen: examVersionSeen(version), impact: examImpact(version.baseline, version.changes), changes: version.changes.map(change => ({ course: change.course.name, kind: change.change, lines: changeLines(change) })) }))).toEqual(item.versions);
        }
    });
    it('uses campus time across midnight, the year boundary and a device daylight-saving transition', () => {
        for (const test of golden.campusTimes) expect(momentNow(new Date(test.instant))).toEqual(test.now);
        expect(momentNow(new Date('2026-11-16T16:00:00Z'))).toEqual({ date: '2026-11-17', min: 0 });
    });
    it('a glance outside the app shows the same day, week, term, due tasks and exams at the same moment', () => {
        const taskLine: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings: golden.labs.meetings as unknown as TeachingMeeting[], labs: golden.labs.labs as unknown as Lab[], exams: [golden.labs.exam as unknown as Exam], holidays, run: null, tasks: golden.tasks.list as unknown as Task[] };
        for (const test of golden.glance.moments) {
            const day = glanceDay(taskLine, test.now);
            expect({ date: day.date, events: day.events.map(event => event.id) }).toEqual(test.day);
            expect(glanceWeek(taskLine, test.now).map(item => ({ date: item.date, events: item.events.map(event => event.id) }))).toEqual(test.week);
            expect(glanceDue(taskLine, test.now).map(task => task.id)).toEqual(test.due);
            expect(glanceExams(taskLine, test.now).map(item => ({ date: item.date, days: item.days, events: item.events.map(event => event.id) }))).toEqual(test.exams);
            expect(glanceNextChange(taskLine, test.now)).toEqual(test.next);
        }
        expect(glanceTerm(taskLine)).toEqual(golden.glance.term);
    });
    it('migrates and synchronizes the same real timetable choices, including clearing labs', () => {
        const test = golden.settingsSync;
        const original = test.original as unknown as Preferences;
        const initial = { ...original, modified: initialModified(original) };
        expect(settingsOf(initial)).toEqual(test.initial);
        expect(mergeSettings(test.initial, test.theirs)).toEqual(test.merged);
        expect(settingsTaken(initial, test.merged)).toEqual(test.taken);
    });
    it('conversations are named by their first question and grouped by the day they last changed', () => {
        const listed = golden.chats.listed as unknown as Parameters<typeof titleOf>[0][] as never[];
        expect((listed as { title: string; thread: Thread }[]).map(chat => titleOf(chat))).toEqual(golden.chats.titles);
        expect(chatGroups(listed as never, golden.chats.now).map(group => [group.name, group.chats.map((chat: { id: string }) => chat.id)])).toEqual(golden.chats.groups);
    });
    it('a conversation branches, and the path shown follows the branches chosen', () => {
        let thread: Thread = emptyThread();
        golden.thread.steps.forEach((step, at) => {
            thread = step.op === 'append' ? threadAppend(thread, step.parent!, step.id, { role: step.role as 'user' | 'assistant', content: step.content! }) : threadChoose(thread, step.id);
            expect({ path: threadPath(thread).map(node => node.id), tip: tip(thread), siblings: Object.fromEntries(thread.nodes.map(node => [node.id, siblings(thread, node.id)])), lineage: lineage(thread, tip(thread)).map(node => node.id) }).toEqual(golden.thread.frames[at]);
        });
    });
    for (const schedule of golden.schedules) for (const { week, cells } of schedule.weeks) {
        it(`${schedule.class}, week ${week}: the same lessons off this week, greyed in place`, () => {
            const meetings = schedule.meetings as unknown as TeachingMeeting[];
            expect(offWeekLessons(meetings, week)).toEqual(cells);
        });
    }
    it('has real lessons off their week to show', () => expect(golden.schedules.some(s => s.weeks.some(w => w.cells.length > 0))).toBe(true));
    for (const day of golden.days) it(`events on ${day.date}: lessons, holidays and 早锻炼 on one line`, () => expect(eventsOn(line, day.date).map(brief)).toEqual(day.events));
    for (const test of golden.moments) it(`next event and 早锻炼 progress at ${test.now.date} ${test.now.min}`, () => {
        const next = nextEvent(line, test.now);
        expect(next && brief(next)).toEqual(test.next);
        expect(runTally(line.run!, test.now)).toEqual(test.run);
        expect(planRuns(line.run!, line, test.now)).toEqual(test.plan);
        expect(weekShown(line, test.now)).toBe(test.week);
    });
    it('ends the term\'s teaching on the same day', () => expect(lastLesson(line)).toBe(golden.lastLesson));
    it('reads every sampled room at every sampled moment the same way', () => {
        const read = makeRoomReader(golden.periods as TeachingPeriod[]);
        for (const test of golden.rooms.cases) {
            const state = read(golden.rooms.days.find(day => day.date === test.date) as unknown as RoomDay, test.room, test.min);
            expect({ tier: state.tier, busy: state.busy, until: state.until, minutes: state.minutes }).toEqual({ tier: test.tier, busy: test.busy, until: test.until, minutes: test.minutes });
        }
    });
    it('keeps the chosen last lesson and previews the later dates of that teaching group', () => {
        for (const { group, end, kept, later } of golden.edgeCases.lastClasses) {
            const rows = finish(line.term, line.meetings, { [group]: end });
            expect(rows.filter(m => m.teaching_class.id === group).map(m => ({ id: m.id, weeks: m.weeks }))).toEqual(kept);
            expect(affected(line.term, line.meetings, line.holidays, group, end)).toEqual(later);
        }
    });
    it('uses the same identities, names and attendance policy', () => {
        for (const test of golden.edgeCases.colours) expect(courseIdentity(test)).toBe(test.identity);
        for (const test of golden.tones) expect(Object.fromEntries(courseTones(golden.schedules.find(schedule => schedule.class === test.class)!.meetings))).toEqual(test.tones);
        for (const test of golden.edgeCases.names) expect({ course: courseName(test.value), short: courseShort(test.value), room: roomLabel(test.value) }).toEqual({ course: test.course, short: test.short, room: test.room });
        for (const test of golden.edgeCases.examAttendance) {
            const exams = golden.edgeCases.attendanceExams as Exam[], choices = test.choices as Record<string, boolean>;
            const roster = examAttendance(exams, choices);
            expect(roster.attending.map(exam => exam.id)).toEqual(test.attending);
            expect(roster.skipped.map(exam => exam.id)).toEqual(test.skipped);
        }
    });
    it('places tasks on the line, groups and orders them, and reads a task typed in one line', () => {
        const t = golden.tasks;
        const list = t.list as unknown as Task[];
        const taskLine: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings: golden.labs.meetings as unknown as TeachingMeeting[], labs: golden.labs.labs as unknown as Lab[], exams: [golden.labs.exam as unknown as Exam], holidays, run: null, tasks: list };
        const brief = (event: ReturnType<typeof eventsOn>[number]) => ({ kind: event.kind, name: event.name, short: event.short, start: event.start, end: event.end, room: event.room, id: event.id, lab: event.lab?.id ?? null });
        const reader = new WebAssembly.Instance(new WebAssembly.Module(readFileSync('core/target/wasm32-unknown-unknown/release/studev_core.wasm')));
        for (const sample of t.suggestions) {
            const input = taskIdeas(taskLine, sample.now.date, sample.setAside);
            expect(localRequest(reader, input)).toEqual(sample.expected);
        }
        for (const day of t.days) {
            expect(eventsOn(taskLine, day.date).map(brief)).toEqual(day.events);
            expect(dueOn(taskLine, day.date).map(task => task.id)).toEqual(day.due);
            expect(layers(eventsOn(taskLine, day.date)).map(item => ({ id: item.event.id, under: item.under }))).toEqual(day.layers);
        }
        expect(list.map(task => ({ id: task.id, group: taskGroup(task, t.now) }))).toEqual(t.groups);
        expect([...list].sort(taskOrder).map(task => task.id)).toEqual(t.order);
        expect(list.flatMap(task => (task.remind ?? []).map(remind => ({ id: task.id, remind, at: reminderAt(task, remind) })))).toEqual(t.reminders);
        for (const test of t.parse) expect(parseQuickTask(test.input, { date: '2026-11-12', min: 600 }, t.courses)).toEqual(test.result);
    });
    it('places labs among lessons and exams, and keeps a person\'s own', () => {
        const labs = golden.labs;
        const meetings = labs.meetings as unknown as TeachingMeeting[];
        const classLabs = labs.labs as unknown as Lab[];
        const labLine: Timeline = { term: golden.term as TeachingTerm, periods: golden.periods as TeachingPeriod[], meetings, labs: classLabs, exams: [labs.exam as unknown as Exam], holidays, tasks: [], run: null };
        const brief = (event: ReturnType<typeof eventsOn>[number]) => ({ kind: event.kind, name: event.name, short: event.short, start: event.start, end: event.end, room: event.room, id: event.id, lab: event.lab?.id ?? null });
        const orders: (readonly EventKind[])[] = [['exam', 'lab', 'class', 'run'], ['class', 'run', 'exam', 'lab']];
        for (const day of labs.days) {
            const events = eventsOn(labLine, day.date);
            expect(events.map(brief)).toEqual(day.events);
            expect(events.map(event => overlapping(labLine, event).map(other => other.id))).toEqual(day.alongside);
            expect(orders.map(order => layers(events, order).map(item => ({ id: item.event.id, under: item.under })))).toEqual(day.layers);
            expect(orders.map(order => clusters(events, order).map(run => ({ front: run.front.id, events: run.events.map(event => event.id), start: run.start, end: run.end })))).toEqual(day.clusters);
        }
        // Two labs at once, and a lab over part of a lecture: both stand, neither is called off.
        expect(labs.days.some(day => day.layers[0]!.some(item => item.under > 0))).toBe(true);
        expect(eventsOn({ ...labLine, labs: [labs.dayOff.lab as unknown as Lab], exams: [] }, labs.dayOff.lab.date).map(brief)).toEqual(labs.dayOff.events);
        for (const test of labs.moments) { const next = nextEvent(labLine, test.now); expect(next ? brief(next) : null).toEqual(test.next); }
        expect(Object.fromEntries(timelineTones(labLine))).toEqual(labs.tones);
        expect(lastLesson(labLine)).toBe(labs.last);
        for (const test of labs.choices) expect(attendingLabs(classLabs, test.choices).map(lab => lab.id)).toEqual(test.expected);
        for (const test of labs.personal) expect(personalLabs(classLabs, test.extraClasses, test.all as unknown as Lab[]).map(lab => lab.id)).toEqual(test.expected);
    });
});
