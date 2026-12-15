import type { CSSProperties } from 'react';
import tokens from '../../../../design/tokens.json';
import { courseIdentity, linkedCourse, type CourseIdentityInput } from '@/world/courses';
import { query } from '@/world/core';

const COURSE_TONE_COUNT = Object.keys(tokens.course.light).length;
export function courseTones(meetings: (CourseIdentityInput & { weekday: number })[]) {
    const days = new Map<string, number>();
    for (const meeting of meetings) {
        const id = courseIdentity(meeting);
        days.set(id, (days.get(id) ?? 0) | (1 << (meeting.weekday - 1)));
    }
    const ids = [...days.keys()].sort();
    const tones = new Map<string, number>();
    if (ids.length) {
        const pairs = query('studev_tones', ids.flatMap(id => [days.get(id)!, 0]));
        for (let i = 0; i < pairs.length; i += 2) tones.set(ids[pairs[i]!]!, pairs[i + 1]!);
    }
    return tones;
}

/** One timetable's colours: a lab takes its course's tone, and a course that only has labs gets one too. */
export const timelineTones = (line: { meetings: (CourseIdentityInput & { weekday: number })[]; labs: (CourseIdentityInput & { weekday: number })[]; courseMeetings?: CourseIdentityInput[] }) =>
    courseTones([...line.meetings, ...line.labs.map(lab => ({ course: linkedCourse(lab, line.courseMeetings ?? line.meetings).course, weekday: lab.weekday }))]);
/** The tone of something on a timeline: a lesson's own, a lab its course's. */
export const eventTone = (tones: Map<string, number>, event: { meeting?: CourseIdentityInput; lab?: CourseIdentityInput }, meetings: CourseIdentityInput[]) =>
    event.meeting ? tones.get(courseIdentity(event.meeting)) : event.lab ? tones.get(courseIdentity(linkedCourse(event.lab, meetings))) : undefined;
export const courseToneStyle = (index: number): CSSProperties => {
    const key = `tone${index % COURSE_TONE_COUNT}` as keyof typeof tokens.course.light;
    return Object.fromEntries(['light', 'dark'].flatMap(theme => Object.entries(tokens.course[theme as 'light' | 'dark'][key]).map(([part, value]) => [`--course-${theme}-${part}`, value]))) as CSSProperties;
};
