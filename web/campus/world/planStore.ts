import type { Plan } from './plan';

const parts = ['courses', 'exams', 'labs', 'last'] as const;
type Part = typeof parts[number];
export interface LocalPlan { plan: Plan; revision?: number; pending?: Part[] }
export interface TermReply { revision: number; plan: Plan | null; conflicts?: Part[] }
export type Choice = { reply: TermReply; local: LocalPlan; keep: 'mine' | 'theirs' };
export const edited = 'studev:personal';
export const planKey = (account: string, term: string) => 'studev_personal:' + (account || 'guest') + ':' + term;

export function readPlan(key: string): LocalPlan {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : { plan: {} };
}
export const unchanged = (key: string, snapshot: LocalPlan) => JSON.stringify(readPlan(key)) === JSON.stringify(snapshot);

function write(key: string, data: LocalPlan, adopted: boolean) {
    const plan = data.plan;
    if (!plan.labs && !plan.courses && !plan.exams && !Object.keys(plan.last ?? {}).length && data.revision === undefined)
        localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(data));
    window.dispatchEvent(new CustomEvent(edited, { detail: { adopted } }));
}

export function savePlan(key: string, before: LocalPlan, plan: Plan) {
    if (!unchanged(key, before)) throw new Error('日程已更新，请重新核对。');
    const pending = parts.filter(k => before.pending?.includes(k) || JSON.stringify(before.plan[k]) !== JSON.stringify(plan[k]));
    write(key, before.revision === undefined ? { plan } : { plan, revision: before.revision, pending }, false);
}

// No revision means this device has never received this term. An absent field
// on first contact has no opinion. Only a subsequent edit can delete a field.
export function termEdits(term: string, local: LocalPlan, choice?: Choice) {
    const fields = local.revision === undefined ? parts.filter(k => local.plan[k] !== undefined) : local.pending ?? [];
    const send = fields.filter(k => choice?.keep !== 'theirs' || !choice.reply.conflicts?.includes(k));
    if (!send.length) return { term };
    return { term, revision: choice?.reply.revision ?? local.revision ?? 0,
        changes: Object.fromEntries(send.map(k => [k, local.plan[k] ?? null])) };
}

export function detachPlan(key: string, local: LocalPlan) {
    if (unchanged(key, local)) write(key, { plan: local.plan }, true);
}

export function receivePlan(key: string, local: LocalPlan, reply: TermReply) {
    if (!unchanged(key, local)) return false;
    if (!reply.conflicts && (local.pending?.length || reply.revision !== local.revision))
        write(key, { plan: reply.plan ?? {}, revision: reply.revision }, true);
    return true;
}
