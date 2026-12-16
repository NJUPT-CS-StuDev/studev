import { eventsOn, type Timeline } from './events';
import { query } from './core';
import { addDays, daysBetween, type Moment } from './time';
import type { Task } from './tasks';

export interface SlotRequest { from: string; to: string; minutes: number; earliest?: number; latest?: number; exclude?: string; due?: Task['due'] }
export interface TimeSlot { date: string; start: number; end: number; clashes: string[]; penalty: number }
/** Only attended events enter the planner. It returns up to 12 proposals and never writes tasks. */
export function availableSlots(line: Timeline, request: SlotRequest, now: Moment, limit = 12): TimeSlot[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 12 || !Number.isInteger(request.minutes) || request.minutes < 1 || request.minutes > 840) return [];
    const days = Math.min(60, daysBetween(request.from, request.to) + 1);
    if (!(days > 0)) return [];
    const offset = (date: string) => Math.max(-1, Math.min(days, daysBetween(request.from, date)));
    const today = offset(now.date), due = request.due ? offset(request.due.date) : days;
    const words = [days, request.minutes, request.earliest ?? 480, request.latest ?? 1320,
        today * 1440 + now.min, due * 1440 + (request.due?.time ?? 1440), limit, 0];
    const ids: string[] = [];
    for (let day = Math.max(today, 0); day < days && day <= due; day++) {
        for (const event of eventsOn(line, addDays(request.from, day))) {
            if (event.id === request.exclude || event.task?.done) continue;
            ids.push(event.id);
            words.push(day, event.start, event.end, event.avoid === 'must' ? 2 : event.avoid === 'allow' ? 0 : 1);
        }
    }
    words[7] = ids.length;
    words.length = Math.max(words.length, 1 + limit * (4 + ids.length));
    const slots = query('studev_slots', words);
    let index = 1;
    return Array.from({ length: slots[0]! }, () => {
        const date = addDays(request.from, slots[index++]!), start = slots[index++]!, penalty = slots[index++]!;
        const clashes = Array.from({ length: slots[index++]! }, () => ids[slots[index++]!]!).sort();
        return { date, start, end: start + request.minutes, clashes, penalty };
    });
}
