import { courseIdentity, linkedCourse } from './courses';
import { readPreferences, writePreferences } from './preferences';
import type { Timeline } from './events';
import { courseShort } from './names';

/** Source events offer ideas, never a task id, execution time, reminder or due date. */
export interface Suggestion { key: string; title: string; course: string; eventDate: string }

export function taskIdeas(line: Timeline, today: string, setAside: readonly string[]) {
    const course = (event: Timeline['labs'][number] | Timeline['exams'][number]) =>
        courseIdentity(linkedCourse(event, line.meetings));
    return {
        kind: 'suggestions', today, setAside,
        titles: line.tasks.filter(t => !t.deleted).map(t => t.title),
        events: [
            ...line.exams.map(e => ({ kind: 'exam', id: e.id, date: e.date, start: e.start,
                name: courseShort(e.course.name), course: course(e) })),
            ...line.labs.map(e => ({ kind: 'lab', id: e.id, date: e.date, start: e.start,
                name: e.project, course: course(e) })),
        ],
    };
}

/** What the list has been told to stop offering: suggestions put aside, and the dragging told of. One of the parts of
 * oneself (preferences.ts), so it goes with one to one's other devices. */
export interface TaskHints { setAside: string[]; dragTold?: true }
export function readHints(): TaskHints { return readPreferences().hints ?? { setAside: [] }; }
export function writeHints(change: (hints: TaskHints) => TaskHints): TaskHints {
    return writePreferences(current => ({ ...current, hints: change(current.hints ?? { setAside: [] }) })).hints ?? { setAside: [] };
}
