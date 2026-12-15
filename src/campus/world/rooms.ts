import { query } from './core';
// A room at a moment: free or not, and for how long.
import type { Room, RoomDay, RoomOccupant, TeachingPeriod } from '@/world/facts';
import { minutesOf } from './time';
import { campusConfig } from '../../../campus.config';

export type RoomTier = 'long' | 'mid' | 'short' | 'busy' | 'other';
export interface RoomState {
    tier: RoomTier; busy: boolean; until: number; minutes: number;
    occupants: (RoomOccupant & { start: number; end: number })[];
    current: (RoomOccupant & { start: number; end: number }) | null;
}
export const isClassroom = (room: Room) => Boolean(room.listed) && room.kinds.some(kind => campusConfig.classrooms.eligibleKinds.some(word => kind.includes(word)));

const tiers = ['other', 'long', 'mid', 'short', 'busy'] as const;

export const makeRoomReader = (periods: TeachingPeriod[]) => {
    const clock = periods.flatMap(p => [p.period, minutesOf(p.start), minutesOf(p.end)]);
    let prior: RoomDay | null | undefined, minute: number;
    const results = new Map<string, RoomState>();
    function prepare(day: RoomDay | null, min: number) {
        const free = new Map<string, number>();
        for (const [period, ids] of Object.entries(day?.free ?? {}))
            for (const id of ids) free.set(id, (free.get(id) ?? 0) | 1 << Number(period));
        const words = [min, periods.length, ...clock];
        const rows = [...new Set(['', ...Object.keys(day?.occupied ?? {}), ...free.keys()])].map(id => {
            const uses = [...(day?.occupied[id] ?? [])].sort((a, b) => a.periods[0] - b.periods[0]);
            const offset = words.length + 2;
            words.push(!day ? -2 : day.free ? free.get(id) ?? 0 : -1, uses.length, 0, 0, 0, 0);
            for (const use of uses) words.push(...use.periods);
            return { id, uses, offset };
        });
        const data = query('studev_rooms', words);
        results.clear();
        for (const { id, uses, offset } of rows) {
            const occupants = uses.map((use, i) => ({ ...use, start: data[offset + 4 + i * 2]!, end: data[offset + 5 + i * 2]! }));
            const tier = tiers[data[offset]!]!;
            results.set(id, { tier, busy: tier === 'busy', until: data[offset + 1]!, minutes: data[offset + 2]!,
                occupants, current: occupants[data[offset + 3]!] ?? null });
        }
        prior = day;
        minute = min;
    }
    return (day: RoomDay | null, id: string, min: number) => {
        if (prior !== day || minute !== min) prepare(day, min);
        return results.get(id) ?? results.get('')!;
    };
};

/** A building as said, as the room data writes it: 教三楼 → 教3. */
export const buildingWord = (said: string) => said.trim().replace(/[一二三四五六七八九]/g, digit => String('一二三四五六七八九'.indexOf(digit) + 1)).replace(/(?<=.)楼$/, '');
