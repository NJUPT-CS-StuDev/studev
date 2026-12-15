import type { RunSettings, RunWindow } from './preferences';
import type { TeachingTerm } from './facts';
import type { CalendarTerm, MorningRun } from './data';
import { query } from './core';
import { addDays, daysBetween, hm, minutesOf, type Moment } from './time';

const epoch = (date: string) => Date.parse(date) / 86_400_000;

/** Campus calendar facts and the user's choices stay separate. The returned dates are a preview. */
export function mornings(rule: MorningRun, days: string[], adjust: number,
    now: Moment, holidays?: Map<string, string>, early?: (date: string) => boolean) {
    const span = daysBetween(rule.start, rule.end) + 1;
    if (span < 1 || span > 366) throw new Error('早锻炼日期有误。');
    const chosen = new Set(days);
    const input = [epoch(rule.start), minutesOf(rule.time[0]), minutesOf(rule.time[1]),
        epoch(now.date), now.min, rule.required, adjust];
    for (let i = 0; i < span; i++) {
        const date = addDays(rule.start, i);
        input.push((chosen.has(date) ? 1 : 0) | (holidays?.has(date) ? 2 : 0) | (early?.(date) ? 4 : 0));
    }
    const output = query('studev_mornings', input);
    const select = (mask: number) => {
        const dates: string[] = [];
        for (let i = 0; i < span; i++) if (output[i + 7]! & mask) dates.push(addDays(rule.start, i));
        return dates;
    };
    const count = output[2]!, planned = output[1]!;
    return {
        tally: { done: output[0]!, planned, count, need: output[3]!, nextBonus: rule.bonus.find(([at]) => at > count + planned) ?? null },
        segments: [output[4]!, output[5]!, output[6]!, output[3]!] as const,
        get available() { return select(8); },
        get proposal() { return select(32); },
    };
}

export const windowOf = ({ start, end, required, time }: MorningRun): RunWindow => ({ start, end, required, time });

export const runBounds = (term: TeachingTerm, calendar?: CalendarTerm) => ({
    start: calendar?.start ?? term.weeks[0]!.start,
    end: calendar?.end ?? term.weeks.at(-1)!.end,
});

/** The notice only fills a blank plan. A student's first edit pins the dates, goal and times. */
export function runRule(term: TeachingTerm, calendar: CalendarTerm | undefined, notice?: MorningRun, saved?: RunWindow): MorningRun {
    const span = runBounds(term, calendar);
    const fields = (a?: RunWindow) => a
        ? [epoch(a.start), epoch(a.end), a.required, minutesOf(a.time[0]), minutesOf(a.time[1])]
        : [0, 0, 0, 0, 0];
    const data = query('studev_run_window', [epoch(span.start), epoch(span.end), ...fields(notice), ...fields(saved)]);
    if (data[5] && notice) return notice;
    return { start: addDays('1970-01-01', data[0]!), end: addDays('1970-01-01', data[1]!),
        required: data[2]!, time: [hm(data[3]!), hm(data[4]!)], bonus: [], fail_score: null, source: '', xianlin: null };
}

export function scopedRun(saved: RunSettings | undefined, rule: MorningRun) {
    const days = saved?.days ?? [];
    const data = query('studev_run_scope', [epoch(rule.start), epoch(rule.end), saved?.adjust ?? 0, ...days.map(epoch)]);
    return { rule, days: days.filter((_, i) => data[3 + i]), adjust: data[2]! };
}
