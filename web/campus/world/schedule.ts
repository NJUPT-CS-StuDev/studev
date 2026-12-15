import type { CampusEvent } from './events';
import { labCourseKey } from '@/world/labs';

export type Avoidance = 'must' | 'prefer' | 'allow';
export interface EventPreference { avoid?: Avoidance; layer?: number }
export type EventPreferences = Record<string, EventPreference>;
/** A course rule and a sitting rule are separate. Task ids persist when a task is moved. */
export function preferenceKey(event: CampusEvent, term: string, series = false): string {
    if (event.task) return `task:${event.id}`;
    let id = event.id;
    if (series) {
        const course = event.meeting?.course ?? event.lab?.course ?? event.exam?.course;
        id = event.lab ? labCourseKey(event.lab) : course?.code?.trim().toUpperCase() || event.meeting?.teaching_class.id || course?.name.trim() || event.kind;
    }
    return `${term}:${event.kind}:${series ? 'course:' : ''}${id}`;
}
export const defaultAvoidance = (event: CampusEvent): Avoidance => event.task?.done ? 'allow' : event.kind === 'exam' || event.kind === 'task' ? 'must' : 'prefer';
export function eventPreference(event: CampusEvent, term: string, preferences: EventPreferences = {}): Required<EventPreference> {
    const sitting = preferences[preferenceKey(event, term)];
    const course = preferences[preferenceKey(event, term, true)];
    return { avoid: sitting?.avoid ?? course?.avoid ?? defaultAvoidance(event), layer: sitting?.layer ?? 0 };
}

/** An exception can be removed without losing its pin or shadowing an inherited rule. */
export function changePreference(event: CampusEvent, term: string, saved: EventPreferences = {},
    change: { avoid: Avoidance | undefined; series: boolean } | { layer: number | undefined }): EventPreferences {
    const events = { ...saved };
    const one = preferenceKey(event, term);
    function set(key: string, avoid?: Avoidance, layer?: number) {
        if (avoid === undefined && layer === undefined) delete events[key];
        else events[key] = { ...(avoid && { avoid }), ...(layer !== undefined && { layer }) };
    }
    if ('layer' in change) set(one, saved[one]?.avoid, change.layer);
    else if (change.series) {
        set(preferenceKey(event, term, true), change.avoid);
        set(one, undefined, saved[one]?.layer);
    } else set(one, change.avoid, saved[one]?.layer);
    return events;
}
