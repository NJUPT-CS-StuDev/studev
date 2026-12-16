import { detachPlan, edited, planKey, readPlan, receivePlan, termEdits, unchanged, type Choice, type LocalPlan, type TermReply } from './planStore';
import { accountId, localKey } from '../../platform/owner';
// Tasks and timetable settings follow the account. Personal memory and appearance stay here.
import type { Task } from './tasks';
import type { Preferences, Section } from './preferences';
import { mergeSettings as mergeParts, mergeTasks as mergeAll, SECTIONS } from '../../../server/contract/merge.mjs';

export type Settings = Partial<Record<Section, { value: unknown; modified: string }>>;
export const mergeTasks = (mine: Task[], theirs: Task[]): Task[] => mergeAll(mine, theirs) as Task[];
export const mergeSettings = (mine: Settings, theirs: Settings): Settings => mergeParts(mine, theirs) as Settings;

/** The parts of one's settings that have changed at some time, as they go to the platform. */
export const settingsOf = (prefs: Preferences): Settings =>
    Object.fromEntries((SECTIONS as Section[]).filter(section => prefs.modified?.[section]).map(section => [section, { value: prefs[section] ?? null, modified: prefs.modified![section]! }]));

/** One's settings with the parts that changed later elsewhere taken in, or null when none did. */
export function settingsTaken(prefs: Preferences, merged: Settings): Preferences | null {
    let next: Preferences | null = null;
    for (const section of SECTIONS as Section[]) {
        const part = merged[section];
        if (!part || part.modified < (prefs.modified?.[section] ?? '')) continue;
        if (part.modified === prefs.modified?.[section] && JSON.stringify(part.value) === JSON.stringify(prefs[section] ?? null)) continue;
        next ??= { ...prefs };
        if (part.value === null || part.value === undefined) delete next[section]; else (next as Record<string, unknown>)[section] = part.value;
        next.modified = { ...next.modified, [section]: part.modified };
    }
    return next;
}

/** Whether two lists hold the same tasks in the same versions, so that a merge that changes nothing is not written. */
const same = (left: Task[], right: Task[]) => left.length === right.length && left.every(task => right.some(other => other.id === task.id && other.modified === task.modified));

type Label = keyof typeof import('../../../design/strings.json').sync;
export interface SyncActivity { at: string; client?: 'web' | 'android' | 'windows' | 'cli'; actions: Label[] }

type Status = 'off' | 'busy' | 'pending' | 'ok' | 'error' | 'offline' | 'conflict';
type Known = { tasks: number; settings: number };
interface Synced { activity?: SyncActivity; known?: Known }
interface Session extends Synced {
    account: string; status: Status;
    conflict?: { term: string; reply: TermReply; local: LocalPlan };
}
interface Reply extends Synced { tasks: Task[]; settings: Settings; schedules: Record<string, TermReply> }
const subscribers = new Set<() => void>();
let current: Session | undefined, started = false, epoch = 0, timer = 0, running = false, again = false, adopting = false;

const setting = (account: string) => localKey('studev_sync', account);
const allowed = (account: string) => account && account === accountId() && localStorage.getItem(setting(account)) !== null;
function display(next: Session) {
    current = next;
    subscribers.forEach(listener => listener());
}
function active(account: string) {
    if (account && account !== accountId()) throw new Error('账号已切换，请重新打开日程。');
    return current?.account === account && current.status !== 'off' && allowed(account);
}
function load() {
    epoch++;
    window.clearTimeout(timer);
    const account = accountId();
    const entry = account && localStorage.getItem(setting(account));
    const prior: Synced = entry ? JSON.parse(entry) : {};
    display({ account, ...prior, status: entry ? 'pending' : 'off' });
    if (entry) void run();
}
function toggle(account: string, enabled: boolean) {
    if (!account || account !== accountId()) throw new Error('请先登录当前账号。');
    if (enabled) localStorage.setItem(setting(account), '{}');
    else localStorage.removeItem(setting(account));
    load();
}
function schedule() {
    if (!current || current.status === 'off' || current.account !== accountId() || adopting) return;
    display({ ...current, status: navigator.onLine ? 'pending' : 'offline' });
    if (running) { again = true; return; }
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void run(), 900);
}

// One exchange owns every source. A pending edit is durable before the timer
// starts. Closing the management menu cannot interrupt it or start another sync.
async function run(choice?: Choice & { term: string }, clear?: string) {
    window.clearTimeout(timer);
    if (!current || current.status === 'off' || current.account !== accountId()) return;
    if (running) { if (!choice && !clear) again = true; return; }
    const { account, known } = current;
    if (!active(account)) return;
    const attempt = epoch, generation = localStorage.getItem('studev_session_generation');
    const valid = () => epoch === attempt && account === accountId() && active(account) && generation === localStorage.getItem('studev_session_generation');
    running = true;
    display({ ...current, status: 'busy' });
    try {
        const [{ api, session }, { readTasks, TASK_NOT_SAVED, writeTasks }, { readPreferences, writePreferences }, { SCHOOL_YEAR }] =
            await Promise.all([import('../../platform/api'), import('./tasks'), import('./preferences'), import('./config')]);
        if ((await session())?.user.id !== account) throw new Error('登录已过期。');
        if (!valid()) return;
        const snapshots = SCHOOL_YEAR.flatMap(({ term: { term } }) => {
            if (clear && term !== clear) return [];
            const key = planKey(account, term);
            return [{ term, key, before: readPlan(key) }];
        });
        if (!snapshots.length) throw new Error('请重新选择学期。');
        if (choice && !unchanged(planKey(account, choice.term), choice.local)) { again = true; return; }
        const schedules = snapshots.map(({ term, before }) => clear ? { term, revision: before.revision, changes: null }
            : termEdits(term, before, choice?.term === term ? choice : undefined));
        const reply = await api<Reply>('/sync', { client: 'web', account, known, schedules,
            tasks: readTasks(account), settings: settingsOf(readPreferences(account)) });
        if (!valid()) return;
        if (snapshots.some(({ term }) => !reply.schedules?.[term])) throw new Error('同步未完成。');
        let conflict: Session['conflict'];
        const now = readTasks(account);
        const merged = mergeTasks(now, reply.tasks);
        adopting = true;
        try {
            if (!same(merged, now) && !writeTasks(() => merged, account)) throw new Error(TASK_NOT_SAVED);
            const beforePrefs = readPreferences(account);
            const taken = settingsTaken(beforePrefs, reply.settings);
            if (taken) writePreferences(() => taken, true, account);
            for (const { term, key, before } of snapshots) {
                const remote = reply.schedules[term]!;
                if (clear) { detachPlan(key, before); toggle(account, false); return; }
                if (!receivePlan(key, before, remote)) again = true;
                else if (remote.conflicts) conflict ??= { term, reply: remote, local: before };
            }
        } finally { adopting = false; }
        const saved = { known: reply.known, activity: reply.activity };
        const raw = JSON.stringify(saved);
        if (localStorage.getItem(setting(account)) !== raw) localStorage.setItem(setting(account), raw);
        display({ account, ...saved, status: again ? 'pending' : conflict ? 'conflict' : 'ok', conflict });
    } catch {
        if (valid()) display({ ...current, status: navigator.onLine ? 'error' : 'offline' });
    } finally {
        running = false;
        if (again) { again = false; schedule(); }
    }
}

export const accountSync = {
    subscribe(listener: () => void) { subscribers.add(listener); return () => { subscribers.delete(listener); }; },
    current: () => current, server: () => undefined,
    toggle,
    retry: () => run(),
    resolve: (keep: Choice['keep']) => current?.conflict && run({ ...current.conflict, keep }),
    clear: (term: string) => run(undefined, term),
};
export function startSync() {
    if (started || typeof window === 'undefined') return;
    started = true;
    load();
    const refresh = () => { if (!running) void run(); };
    window.addEventListener('studev:account', () => { if (accountId() !== current?.account) load(); });
    for (const event of ['studev:tasks', 'studev:preferences', edited])
        window.addEventListener(event, schedule);
    window.addEventListener('storage', e => {
        if (!e.key || accountId() !== current?.account || e.key === 'studev_session_generation' ||
            (e.key === setting(accountId()) && (!e.oldValue || !e.newValue))) load();
        else if ([localKey('studev_tasks'), localKey('studev_prefs')].includes(e.key) ||
            e.key.startsWith('studev_personal:' + accountId() + ':')) schedule();
    });
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('offline', () => { if (current && current.status !== 'off') display({ ...current, status: 'offline' }); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
}
