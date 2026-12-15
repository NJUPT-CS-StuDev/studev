import { query } from './core';
// A room at a moment: free or not, and for how long.
import type { Room, RoomDay, RoomOccupant, TeachingPeriod } from '@/world/facts';
import { minutesOf } from './time';

export type RoomTier = 'long' | 'mid' | 'short' | 'busy' | 'other';
export interface RoomState {
    tier: RoomTier; busy: boolean; until: number; minutes: number;
    occupants: (RoomOccupant & { start: number; end: number })[];
    current: (RoomOccupant & { start: number; end: number }) | null;
}
export function roomInfo(id: string, listed = false, kinds: readonly string[] = []) {
    const text = id + kinds.join('\0');
    const words = [Number(listed), id.length];
    for (let i = 0; i < text.length; i++) words.push(text.charCodeAt(i));
    const data = query('studev_room_info', words);
    return { room: data[0] !== 0, placed: data[0] === 2, classroom: data[1] === 1 };
}
const classrooms = new WeakMap<Room, boolean>();
export function isClassroom(room: Room): boolean {
    let eligible = classrooms.get(room);
    if (eligible === undefined) {
        eligible = roomInfo(room.id, room.listed, room.kinds).classroom;
        classrooms.set(room, eligible);
    }
    return eligible;
}

const tiers = ['other', 'long', 'mid', 'short', 'busy'] as const;

export const makeRoomReader = (periods: TeachingPeriod[]) => {
    const clock = periods.flatMap(p => [p.period, minutesOf(p.start), minutesOf(p.end)]);
    function index(day: RoomDay | null) {
        const free = new Map<string, number>();
        for (const [period, ids] of Object.entries(day?.free ?? {}))
            for (const id of ids) free.set(id, (free.get(id) ?? 0) | 1 << Number(period));
        const rooms = new Map<string, ReturnType<typeof row>>();
        function row(id: string) {
            const uses = [...(day?.occupied[id] ?? [])].sort((a, b) => a.periods[0] - b.periods[0]);
            const mask = !day ? -2 : day.free ? free.get(id) ?? 0 : -1;
            const words = [0, periods.length, ...clock, mask, uses.length, 0, 0, 0, 0];
            const offset = words.length - 4;
            for (const use of uses) words.push(...use.periods);
            let state: RoomState | undefined;
            return (minute: number) => {
                if (state && words[0] === minute) return state;
                words[0] = minute;
                const data = query('studev_rooms', words);
                const occupants = state?.occupants ?? uses.map((use, i) => ({
                    ...use, start: data[offset + 4 + i * 2]!, end: data[offset + 5 + i * 2]!,
                }));
                const tier = tiers[data[offset]!]!;
                return state = { tier, busy: tier === 'busy', until: data[offset + 1]!, minutes: data[offset + 2]!,
                    occupants, current: occupants[data[offset + 3]!] ?? null };
            };
        }
        return (id: string, minute: number) => {
            let read = rooms.get(id);
            if (!read) rooms.set(id, read = row(id));
            return read(minute);
        };
    }
    let cached: RoomDay | null | undefined, read: ReturnType<typeof index>;
    return (day: RoomDay | null, id: string, minute: number) => {
        if (cached !== day) { read = index(day); cached = day; }
        return read(id, minute);
    };
};

/** A building as said, as the room data writes it: 教三楼 → 教3. */
export const buildingWord = (said: string) => said.trim().replace(/[一二三四五六七八九]/g, digit => String('一二三四五六七八九'.indexOf(digit) + 1)).replace(/(?<=.)楼$/, '');
