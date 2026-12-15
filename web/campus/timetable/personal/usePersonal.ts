import { accountId as owner } from '../../../platform/owner';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { empty, hasPlan, type Plan, type Projection } from './model';
import { project } from './reader';
import { useSource } from '@/app/useSource';
import { examsPublished, loadClassExams, loadExamRecord, loadExams, loadMeetings } from '@/world/data';

interface Remote { revision: number; plan: Plan | null }
const parts = ['courses', 'exams', 'last'] as const;
type Part = typeof parts[number];
interface Local { plan: Plan; revision?: number; pending?: Part[] }
const changes = (plan: Plan, fields: readonly Part[] = parts) =>
    Object.fromEntries(fields.map(field => [field, plan[field] ?? null]));
const changed = 'studev:personal';
const blank: Local = { plan: {} };
const storageKey = (account: string, term: string) => `studev_personal:${account || 'guest'}:${term}`;
function read(key: string): Local {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) as Local : blank;
}
function write(key: string, next: Local) {
    if (!hasPlan(next.plan) && next.revision === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(changed));
}

// The timetable and the profile menu can show the same schedule. A pending save
// belongs to the account and term, so closing a sheet must not cancel it.
const syncing = new Map<string, Promise<void>>();
function sync(key: string, account: string, data: Local, exchange: (edit?: { revision: number; changes: ReturnType<typeof changes> }) => Promise<Remote>) {
    const revision = data.revision;
    if (revision === undefined || !account) return Promise.resolve();
    const snapshot = JSON.stringify(data);
    const id = key + ':' + snapshot;
    const current = () => owner() === account && JSON.stringify(read(key)) === snapshot;
    const active = syncing.get(id);
    if (active) return active;
    const request = (async () => {
        if (data.pending?.length) await new Promise(resolve => window.setTimeout(resolve, 700));
        if (!current()) return;
        const remote = await exchange(data.pending?.length ? { revision, changes: changes(data.plan, data.pending) } : undefined);
        if (current() && (data.pending?.length || remote.revision !== revision))
            write(key, { plan: remote.plan ?? {}, revision: remote.revision });
    })().finally(() => syncing.delete(id));
    syncing.set(id, request);
    return request;
}

/** The local projection is immediately available. A catalog arriving later
 * can improve a match but cannot replace another user's data or block import. */
export function useProjection(plan?: Plan, classId?: string) {
    const catalog = useSource(plan?.courses ? loadMeetings : undefined);
    const compare = plan?.exams && examsPublished;
    const exams = useSource(compare ? loadExams : undefined);
    const record = useSource(compare ? loadExamRecord : undefined);
    const reference = useSource(classId && plan?.exams && !plan.exams.rows.length ? loadClassExams : undefined, classId);
    const [resolved, setResolved] = useState<{ source: string; rows: Projection; error?: string }>();
    const source = useMemo(() => JSON.stringify({ courses: plan?.courses, exams: plan?.exams }), [plan]);
    const present = Boolean(plan?.courses || plan?.exams);
    useEffect(() => {
        if (!present) return;
        let live = true;
        const records: Plan = JSON.parse(source);
        project(records, catalog.state === 'available' ? catalog.value : [], exams.state === 'available' ? exams.value : null, reference.state === 'available' ? reference.value : [])
            .then(rows => {
                if (live) setResolved({ source, rows });
            }, reason => {
                if (live) setResolved({ source, rows: empty, error: reason instanceof Error ? reason.message : '个人日程暂时无法读取。' });
            });
        return () => { live = false; };
    }, [present, source, catalog, exams, reference]);
    const current = present && resolved?.source === source ? resolved : undefined;
    const rows = useMemo(() => current ? {
        ...current.rows, coursesPending: catalog.state === 'unavailable',
        checked: exams.state === 'available' && record.state === 'available' ? record.value.checked : null,
    } : empty, [current, catalog, exams, record]);
    return { rows, ready: !present || Boolean(current), error: current?.error ?? '' };
}

export function usePersonal(term: string, classId?: string) {
    const [current, setCurrent] = useState({ key: '', account: '', data: blank });
    const [issue, setIssue] = useState('');
    const [storageFault, setStorageFault] = useState('');
    const { account, key, data } = current;
    const ready = Boolean(term && key === storageKey(account, term));
    const plan = ready ? data.plan : blank.plan;
    useEffect(() => {
        if (!term) return;
        const refresh = () => {
            const account = owner(), key = storageKey(account, term);
            try {
                const data = read(key);
                setCurrent(previous => previous.key === key && JSON.stringify(previous.data) === JSON.stringify(data) ? previous : { key, account, data });
                setStorageFault('');
            } catch {
                setCurrent({ key: '', account, data: blank });
                setStorageFault('本机个人日程不可读，原有内容已保留。请检查浏览器的网站存储权限。');
            }
        };
        refresh();
        const events = [changed, 'storage', 'studev:account'];
        events.forEach(e => window.addEventListener(e, refresh));
        return () => events.forEach(e => window.removeEventListener(e, refresh));
    }, [term]);

    useEffect(() => { setIssue(''); }, [key]);

    const projection = useProjection(plan, classId);

    const replace = useCallback((next: Local) => {
        if (!ready || account !== owner() || JSON.stringify(read(key)) !== JSON.stringify(data)) throw new Error('日程已变更，请重新核对。');
        write(key, next);
        setIssue('');
    }, [account, data, key, ready]);
    const exchange = useCallback(async (edit?: { revision: number; changes: ReturnType<typeof changes> | null }) => {
        if (!account || owner() !== account) throw new Error('请先登录当前账号。');
        const { api, requestSession } = await import('../../../platform/api');
        if ((await requestSession())?.user.id !== account) throw new Error('登录状态已变化，请重新登录。');
        return api<Remote>('/sync/schedule', { account, term, ...edit });
    }, [account, term]);

    const syncIssue = (e: unknown) => setIssue(e instanceof Error ? e.message : '同步失败，已保留本机日程。');
    const save = (plan: Plan) => {
        const pending = parts.filter(key => data.pending?.includes(key) || JSON.stringify(plan[key]) !== JSON.stringify(data.plan[key]));
        const next = data.revision === undefined ? { plan } : { plan, revision: data.revision, pending };
        replace(next);
        void sync(key, account, next, exchange).catch(syncIssue);
    };
    useEffect(() => {
        if (!ready || data.revision === undefined) return;
        let live = true;
        const refresh = () => {
            void sync(key, account, data, exchange).then(() => { if (live) setIssue(''); }, e => { if (live) syncIssue(e); });
        };
        refresh();
        window.addEventListener('online', refresh);
        window.addEventListener('focus', refresh);
        return () => { live = false; window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
    }, [account, data, exchange, key, ready]);

    return { plan, account, issue, fault: storageFault || projection.error, save, exchange, enabled: data.revision !== undefined,
        pending: Boolean(data.pending?.length), ready: ready && projection.ready,
        rows: projection.rows,
        stop: () => replace({ plan }),
        async adopt(remote: Remote) { replace({ plan: remote.plan ?? {}, revision: remote.revision }); },
        async upload(remote: Remote) {
            const next = await exchange({ revision: remote.revision, changes: changes(plan) });
            replace({ plan, revision: next.revision });
        },
        async clear(remote: Remote) { await exchange({ revision: remote.revision, changes: null }); replace({ plan }); },
    };
}
export type Personal = ReturnType<typeof usePersonal>;
