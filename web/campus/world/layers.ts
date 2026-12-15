import { query } from './core';
import type { CampusEvent, EventKind, Timeline } from './events';

/** The order is also the stable encoding of the five kinds at the native boundary. */
export const LAYER_ORDER: readonly EventKind[] = ['exam', 'lab', 'run', 'class', 'task'];
const width = 10;

export function calendarLayers(order: readonly EventKind[], editing: EventKind | null) {
    const n = LAYER_ORDER.length;
    const table = query('studev_calendar_layers', [editing ? LAYER_ORDER.indexOf(editing) : -1,
        ...order.map(kind => LAYER_ORDER.indexOf(kind)), ...Array(n * (1 << n)).fill(0)]);
    const rows = Array.from({ length: 1 << n }, (_, mask) => {
        const start = 1 + n + mask * n;
        return Array.from(table.subarray(start, start + n)).filter(i => i >= 0).map(i => LAYER_ORDER[i]!);
    });
    return (kinds: EventKind[]) => rows[kinds.reduce((mask, kind) => mask | 1 << LAYER_ORDER.indexOf(kind), 0)]!;
}

/** All projections refer to the same objects. A hidden kind is omitted from 'order'. */
export function arrange(events: CampusEvent[], order: readonly EventKind[] = LAYER_ORDER, selected?: CampusEvent) {
    const input = [order.length, selected ? events.findIndex(e => e.id === selected.id) : -1, ...order.map(kind => LAYER_ORDER.indexOf(kind))];
    const offset = input.length;
    const ids = events.map(e => e.id).sort();
    for (const event of events) {
        const pin = event.layer ?? 0;
        input.push(LAYER_ORDER.indexOf(event.kind), event.start, event.end, Math.floor(pin / 2 ** 32), pin | 0, ids.indexOf(event.id), 0, 0, 0, 0);
    }
    const data = events.length ? query('studev_layers', input) : new Int32Array(2);
    const read = (i: number, field: number) => data[offset + width * i + field]!;
    const eventAt = (i: number, field: number) => events[read(i, field)]!;
    const count = data[0]!;
    return {
        get time() { return Array.from({ length: count }, (_, i) => eventAt(i, 0)); },
        get peers() { return Array.from({ length: data[1]! }, (_, i) => eventAt(i, 9)); },
        get overlaps() { return this.time.filter((_, i) => read(i, 6)); },
        get layers() { return Array.from({ length: count }, (_, i) => ({ event: eventAt(i, 1), under: read(i, 2), labelStart: read(i, 7), labelEnd: read(i, 8) })); },
        get clusters() {
            const groups: { front: CampusEvent; events: CampusEvent[]; start: number; end: number }[] = [];
            for (let i = 0; i < count; i++) {
                const event = eventAt(i, 3), front = eventAt(i, 4);
                if (groups.at(-1)?.front !== front) groups.push({ front, start: event.start, end: read(i, 5), events: [] });
                groups.at(-1)!.events.push(event);
            }
            return groups;
        },
    };
}

/** Day, week and term cells share this projection. Reminders, attendance and planning keep the complete timeline. */
export function visibleLine(line: Timeline, hidden: readonly EventKind[] = []): Timeline {
    if (!hidden.length) return line;
    return {
        ...line, courseMeetings: line.courseMeetings ?? line.meetings,
        meetings: hidden.includes('class') ? [] : line.meetings,
        labs: hidden.includes('lab') ? [] : line.labs,
        exams: hidden.includes('exam') ? [] : line.exams,
        tasks: hidden.includes('task') ? [] : line.tasks,
        run: hidden.includes('run') ? null : line.run,
    };
}
