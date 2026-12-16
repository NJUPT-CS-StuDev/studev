// The timeline written as iCalendar, once, from the person's own timetable: what they see is what
// their calendar gets. Keeping a calendar up to date is the Android app's job.
import type { Exam, Lab } from '@/world/facts';
import type { CalendarTerm } from '@/world/data';
import type { RunPlan, Timeline } from '@/world/events';
import { examReminders } from '../../../../design/strings.json';
import { query } from '@/world/core';
import { lessons } from '@/world/teaching';
import { examWarning } from '@/world/exams';
import { courseName, roomLabel } from '@/world/names';
import { addDays, minutesOf } from '@/world/time';
import { personalCourseName } from '@/world/courses';

/** What can go into the file; the Android app writes each as its own calendar on the phone. */
export const CALENDARS = [
    { kind: 'lessons', name: '课程' },
    { kind: 'exams', name: '考试' },
    { kind: 'tasks', name: '待办' },
    { kind: 'run', name: '早锻炼' },
] as const;
export type CalendarKind = typeof CALENDARS[number]['kind'];

/** When an exam reminds: a few days to prepare, the evening before to check, an hour or two to leave. */
export type ExamReminder = keyof typeof examReminders;
export const EXAM_REMINDERS = (Object.keys(examReminders) as ExamReminder[]).map(key => ({ key, name: examReminders[key] }));
export const DEFAULT_EXAM_REMINDERS: ExamReminder[] = ['eve', 'hour'];
/** Minutes before an exam starting at `start` (minutes into its day). */
export const examReminderMinutes = (key: ExamReminder, start: number): number =>
    query('studev_reminders', [start, 0, 0, 0, 0])[EXAM_REMINDERS.findIndex(item => item.key === key)]!;
export const LESSON_REMINDER = 15;
export const RUN_REMINDER = 30;

interface Entry {
    uid: string; summary: string; location: string; description: string; date: string;
    /** Minutes into the day; absent for a whole-day entry, which then runs to `last`. */
    start?: number; end?: number; last?: string;
    /** A weekly series: its final date, and the weeks it skips. */
    until?: string; skip?: string[];
    reminders: number[];
    transparent?: boolean;
}

/** Encode the selected events in Core, including their timezone, alarms and recurrence. */
export function calendarRequest(name: string, entries: Entry[], stamp: Date) {
    return { kind: 'ical', name, entries, stamp: stamp.toISOString() } as const;
}

/** Each lesson is one weekly series over the dates the timeline holds it: its weeks, minus holidays. */
export function lessonEntries(line: Timeline): Entry[] {
    return lessons(line.term, line.meetings, line.holidays, line.periods).flatMap(({meeting, dates: occurrences, start, end}) => {
        const active = occurrences.filter(day => day.status === 1).sort((a, b) => a.week - b.week);
        const dates = active.map(day => day.date);
        if (start < 0 || !dates.length) return [];
        const skip: string[] = [];
        for (let date = dates[0]!; date < dates.at(-1)!; date = addDays(date, 7)) if (!dates.includes(date)) skip.push(date);
        const weeks = active.map(day => day.week);
        return [{
            uid: `${meeting.id}`, summary: personalCourseName(meeting, line.courseMeetings ?? line.meetings, line.names) ?? courseName(meeting.course.name), location: roomLabel(meeting.room ?? meeting.location),
            description: [`第 ${weeks[0]}–${weeks.at(-1)} 周`, meeting.teachers.map(teacher => teacher.name).join('、')].filter(Boolean).join(' · '),
            date: dates[0]!, start, end, until: dates.at(-1)!, skip, reminders: [LESSON_REMINDER],
        }];
    });
}

/** Each lab sitting the timeline holds, on its own date. */
export const labEntries = (line: Timeline): Entry[] => line.labs.map((lab: Lab) => ({
    uid: lab.id, summary: `实验 · ${personalCourseName(lab, line.courseMeetings ?? line.meetings, line.names) ?? courseName(lab.course.name)}`, location: roomLabel(lab.room ?? lab.place),
    description: [lab.project, lab.teachers.join('、')].filter(Boolean).join(' · '),
    date: lab.date, start: minutesOf(lab.start), end: minutesOf(lab.end), reminders: [LESSON_REMINDER],
}));

export const examEntries = (exams: Exam[], reminders: ExamReminder[], line?: Timeline): Entry[] => exams.map(exam => ({
    uid: exam.id, summary: `${examWarning(exam)}考试 · ${(line && personalCourseName(exam, line.courseMeetings ?? line.meetings, line.names)) ?? courseName(exam.course.name)}`, location: roomLabel(exam.room ?? exam.location),
    description: [exam.review && exam.note, exam.teacher ? `任课老师 ${exam.teacher}` : '', exam.students ? `本考场 ${exam.students} 人` : ''].filter(Boolean).join(' · '),
    date: exam.date, start: minutesOf(exam.start), end: minutesOf(exam.end),
    reminders: reminders.map(key => examReminderMinutes(key, minutesOf(exam.start))),
}));

export const runEntries = ({ rule, days }: RunPlan): Entry[] => days.map(date => ({
    uid: `run-${date}`, summary: '早锻炼', location: rule.xianlin?.route.join(' ↔ ') ?? '', description: '',
    date, start: minutesOf(rule.time[0]), end: minutesOf(rule.time[1]), reminders: [RUN_REMINDER],
}));

/** A planned work block occupies its time. A deadline is only a transparent marker. */
export const taskEntries = (line: Timeline): Entry[] => line.tasks.filter(task => !task.parent && !task.done).flatMap(task => {
    const out: Entry[] = [];
    if (task.date && task.start !== undefined) out.push({ uid: `task-${task.id}-plan`, summary: task.title, location: '', description: task.note ?? '',
        date: task.date, start: task.start, end: task.end ?? Math.min(1440, task.start + 30), reminders: task.remind ?? [] });
    if (task.due) out.push({ uid: `task-${task.id}-due`, summary: `截止 · ${task.title}`, location: '', description: task.note ?? '', date: task.due.date,
        ...(task.due.time !== undefined ? { start: task.due.time, end: task.due.time + 1 } : {}),
        reminders: task.due.time !== undefined ? task.due.remind ?? [] : (task.due.remind ?? []).map(minute => -minute), transparent: true });
    return out;
});

/**
 * The days in a term without lessons, whole-day, so a gap among the lessons says why it is there.
 * The break and holidays outside the term are left out: nobody follows lessons through them.
 */
export const daysOffEntries = (terms: CalendarTerm[]): Entry[] => terms.flatMap(term => [...term.holidays, ...term.events]
    .filter(item => item.start >= term.start && item.start <= term.end)
    .map(item => ({ uid: `off-${item.start}-${item.name}`, summary: `${item.name} · 不上课`, location: '', description: '', date: item.start, last: item.end, reminders: [] })))

export function downloadCalendar(filename: string, content: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
