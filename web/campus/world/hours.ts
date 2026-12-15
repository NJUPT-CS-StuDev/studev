import { query } from './core';
import { minutesOf, hm } from './time';

export type OpenState = 'open' | 'closing' | 'closed' | 'unknown';
export const openingLabel: Record<OpenState, string> = { open: '营业中', closing: '即将关闭', closed: '已关闭', unknown: '' };
export interface HoursStatus { state: OpenState; today: string; closesAt?: string }
export interface OpeningHours { week: Record<string, [string, string][]>; note?: string }
const schedules = new WeakMap<OpeningHours, number[]>();
const states = ['unknown', 'closed', 'closing', 'open'] as const;

export function openingStatus(hours: OpeningHours | undefined, now: { day: number; hour: number; minute: number }): HoursStatus {
    if (!hours) return { state: 'unknown', today: '' };
    let words = schedules.get(hours);
    if (!words) {
        words = [0, 0];
        for (const [weekday, periods] of Object.entries(hours.week))
            for (const [a, b] of periods) words.push(Number(weekday), minutesOf(a), minutesOf(b));
        schedules.set(hours, words);
    }
    words[0] = now.day;
    words[1] = now.hour * 60 + now.minute;
    const result = query('studev_hours', words);
    const state = states[result[0]!]!;
    const today = hours.week[String(now.day)] ?? [];
    return {
        state, today: today.length ? today.map(pair => pair.join('–')).join(' · ') : '今日不开放',
        ...(state === 'closed' ? {} : { closesAt: hm(result[1]!) }),
    };
}
