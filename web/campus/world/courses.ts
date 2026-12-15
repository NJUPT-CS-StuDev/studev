// What a person changed about their courses beyond hiding and adding: a name of their own for a course (板块课
// becomes 男生足球), and courses of their own (an elective, a lab the sheets miss, a practical that takes the week).
// A course of one's own becomes ordinary meetings, so everything a timetable does works on it unchanged.
import type { TeachingMeeting } from '@/world/facts';
import { courseName } from './names';

export type CourseIdentityInput = { course: Pick<TeachingMeeting['course'], 'code' | 'name'> };
export const courseIdentity = (meeting: CourseIdentityInput): string => (
    meeting.course.code?.trim().toUpperCase() || meeting.course.name.trim().replace(/\s+/g, ' ')
);
/**
 * A lab belongs to a lesson's course when the two carry the same course code, or the same name: the lab sheet
 * often gives a lab its own code (Linux 编程 labs are B0301371S, its lessons JS113701S), never a different name.
 */
export const sameCourse = (left: CourseIdentityInput, right: CourseIdentityInput) =>
    courseIdentity(left) === courseIdentity(right) || courseName(left.course.name).toLowerCase() === courseName(right.course.name).toLowerCase();
/** The course a lab's colour and links follow: that of the lesson it belongs to, or its own. */
export const linkedCourse = (lab: CourseIdentityInput, meetings: CourseIdentityInput[]) => meetings.find(meeting => sameCourse(lab, meeting)) ?? lab;

export interface CustomCourse {
    id: string; name: string;
    /** The weekdays it meets, 1 for Monday. */
    days: number[];
    periods: [number, number];
    weeks: number[];
    room?: string; teacher?: string;
}

/** A teaching class is one selectable course. Same-named classes taught separately stay separate. */
export interface ManagedCourse {
    id: string;
    meetings: TeachingMeeting[];
    source: 'class' | 'added' | 'custom';
    hidden: boolean;
    custom?: CustomCourse;
}

export function managedCourses(own: TeachingMeeting[], all: TeachingMeeting[], edits: { hidden: string[]; added: string[]; custom?: CustomCourse[] }): ManagedCourse[] {
    const groups = new Map<string, ManagedCourse>();
    for (const meeting of own) {
        const id = meeting.teaching_class.id;
        const group = groups.get(id) ?? { id, meetings: [], source: 'class' as const, hidden: edits.hidden.includes(id) };
        if (!group.meetings.some(item => item.id === meeting.id)) group.meetings.push(meeting);
        groups.set(id, group);
    }
    for (const meeting of all) {
        const id = meeting.teaching_class.id;
        if (!edits.added.includes(id)) continue;
        const group = groups.get(id) ?? { id, meetings: [], source: 'added' as const, hidden: false };
        if (!group.meetings.some(item => item.id === meeting.id)) group.meetings.push(meeting);
        groups.set(id, group);
    }
    for (const custom of edits.custom ?? []) groups.set(`custom:${custom.id}`, { id: `custom:${custom.id}`, meetings: customMeetings(custom), source: 'custom', hidden: false, custom });
    return [...groups.values()].map(group => ({ ...group, meetings: group.meetings.sort((a, b) => a.weekday - b.weekday || a.periods[0] - b.periods[0] || a.weeks[0]! - b.weeks[0]!) }));
}

/** A course of one's own as the meetings a timetable draws, one for each of its days. */
export const customMeetings = (course: CustomCourse): TeachingMeeting[] => course.days.map(day => ({
    id: `custom:${course.id}:${day}`,
    course: { code: null, name: course.name, category: null, nature: null, credits: null, hours: null, hours_composition: null, assessment: null, exam: null },
    teachers: course.teacher ? [{ id: course.teacher, name: course.teacher, title: null, role: null, weeks: course.weeks }] : [],
    teaching_class: { id: `custom:${course.id}`, size: null },
    campus: null, room: course.room ?? null, location: course.room ?? null, weekday: day, periods: course.periods, weeks: course.weeks, method: null, classes: [],
}));

/** An authored display name never rewrites the public course fact or passes through name shortening. */
export const personalCourseName = (item: { course: { code: string | null; name: string }; teaching_class?: { id: string } }, meetings: TeachingMeeting[], names: Record<string, string> | undefined) =>
    item.teaching_class?.id.startsWith('custom:') ? item.course.name : names?.[courseIdentity(linkedCourse(item, meetings))];

/** "1-16", "1-8,10,12-14", "单1-15", "双 2-16": the weeks written; null when the text is not weeks. */
export function parseWeeks(text: string, last: number): number[] | null {
    const parity = /^\s*单/.test(text) ? 1 : /^\s*双/.test(text) ? 0 : null;
    const body = text.replace(/^\s*[单双]\s*/, '').replace(/周/g, '');
    const weeks = new Set<number>();
    for (const part of body.split(/[,，、\s]+/).filter(Boolean)) {
        const match = /^(\d{1,2})(?:[-~–](\d{1,2}))?$/.exec(part);
        if (!match) return null;
        const from = Number(match[1]), to = Number(match[2] ?? match[1]);
        if (from < 1 || to < from || to > last) return null;
        for (let week = from; week <= to; week++) if (parity === null || week % 2 === parity) weeks.add(week);
    }
    return weeks.size ? [...weeks].sort((a, b) => a - b) : null;
}
