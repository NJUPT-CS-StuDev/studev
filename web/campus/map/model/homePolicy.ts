import { PRODUCT_CONFIG } from '@/world/product';
import type { Place } from './space';
import type { Position } from 'wayfind';

import { openingStatus } from '@/world/hours';
export interface CampusTime { day: number; hour: number; minute: number }

/** Campus presentation always uses China time, including visitors abroad. */
export function campusTime(date = new Date()): CampusTime {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: PRODUCT_CONFIG.TIME_ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)!.value;
    return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1, hour: Number(get('hour')), minute: Number(get('minute')) };
}

export { openingStatus, openingLabel, type HoursStatus, type OpenState } from '@/world/hours';

/** Where people on campus go at each part of the day, most likely first, as categories of the map's vocabulary. */
export const momentAt = (hour: number): readonly string[] =>
    hour >= 5 && hour <= 10 ? ['教学楼', '图书馆', '食堂']
        : hour >= 11 && hour <= 13 ? ['食堂', '超市便利']
            : hour >= 14 && hour <= 16 ? ['教学楼', '图书馆', '体育']
                : hour >= 17 && hour <= 18 ? ['食堂', '超市便利']
                    : hour >= 19 && hour <= 21 ? ['图书馆', '教学楼', '体育']
                        : ['宿舍', '超市便利'];
/** What closes and is then no use to suggest. */
const CLOSES = ['食堂', '超市便利'];
const onCampus = (place: Place) => place.id.startsWith(`${PRODUCT_CONFIG.CAMPUS.id}/`);

export function distance(a: Position, b: Position): number {
    const rad = Math.PI / 180;
    const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
    return 6371008.8 * 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}

/** What is good to go to now, nearest first from `from`: where one is, or the middle of the campus. */
export function recommendations(places: Place[], now: CampusTime, from: Position, category?: string | null) {
    const stateOrder = { open: 0, closing: 0, unknown: 1, closed: 2 };
    const shown = new Map<string | undefined, number>();
    const order = momentAt(now.hour);
    return places.filter(p => (p.kind === 'building' || p.kind === 'place') && p.centre && (category ? p.category === category : onCampus(p) && order.includes(p.category ?? '')))
        .map(place => ({ place, distance: distance(from, place.centre!), status: openingStatus(place.hours, now) }))
        .filter(item => category || !(CLOSES.includes(item.place.category ?? '') && item.status.state === 'closed'))
        .sort((a, b) => (category ? 0 : order.indexOf(a.place.category!) - order.indexOf(b.place.category!)) || stateOrder[a.status.state] - stateOrder[b.status.state] || a.distance - b.distance || (a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0))
        .filter(({ place }) => { if (category) return true; const count = shown.get(place.category) ?? 0; shown.set(place.category, count + 1); return count < 3; });
}
