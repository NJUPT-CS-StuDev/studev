import type { RunSettings } from './preferences';
import type { MorningRun } from './data';
import { query } from './core';
import { addDays, daysBetween, minutesOf, type Moment } from './time';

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
        get available() { return select(8); },
        get proposal() { return select(32); },
    };
}

export function scopedRun(saved: RunSettings | undefined, term: string, rule: MorningRun): RunSettings {
    if (!saved) return { term, days: [], adjust: 0 };
    const match = saved.term ? Number(saved.term === term) : -1;
    const data = query('studev_run_scope', [epoch(rule.start), epoch(rule.end), match, saved.adjust, ...saved.days.map(epoch)]);
    return { term, days: saved.days.filter((_, i) => data[4 + i]), adjust: data[3]!, ...(data[2] ? { on: saved.on } : {}) };
}
