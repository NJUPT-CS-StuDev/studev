import { query } from './core';
import type { CampusEvent } from './events';
import type { TeachingPeriod } from './facts';
import { minutesOf } from './time';

export function weekFrame(events: CampusEvent[], days: number, wide: boolean) {
    const data = query('studev_week_frame', [
        Number(wide), days, Math.min(1440, ...events.map(e => e.start)), Math.max(0, ...events.map(e => e.end)),
    ]);
    return { columns: data[0]!, bounds: [data[1]!, data[2]!] as const };
}

/** Fractional positions stay fixed when the chosen week or window height changes. */
export function weekAxis(periods: readonly TeachingPeriod[]) {
    const input = [periods.length, ...periods.flatMap(p => [minutesOf(p.start), minutesOf(p.end)])];
    const data = query('studev_week_axis', input.concat(Array(1441 - input.length).fill(0)));
    return (minute: number) => data[minute]! / data[1440]!;
}
