import { useCallback, useEffect, useMemo, useState } from 'react';
import { empty, hasPlan, type Plan, type Projection } from './model';
import { project } from './reader';

interface Remote { revision: number; plan: Plan | null }
const parts = ['courses', 'exams', 'last'] as const;
type Part = typeof parts[number];
interface Local { plan: Plan; revision?: number; pending?: Part[] }
const changes = (plan: Plan, fields: readonly Part[] = parts) =>
    Object.fromEntries(fields.map(field => [field, plan[field] ?? null]));
const changed = 'studev:personal';
const blank: Local = { plan: {} };
const owner = (): string => {
    try { return JSON.parse(localStorage.getItem('studev_auth_user') ?? 'null')?.id ?? ''; }
    catch { return ''; }
};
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

export function usePersonal(term: string) {
    const [current, setCurrent] = useState({ key: '', account: '', data: blank });
    const [issue, setIssue] = useState('');
    const [storageFault, setStorageFault] = useState('');
    const [fault, setFault] = useState('');
    const [resolved, setResolved] = useState<{ key: string; result: Projection }>();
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

    // A change of attendance or the last lesson does not change the printed records.
    const source = useMemo(() => JSON.stringify({ courses: plan.courses, exams: plan.exams }), [plan]);
    useEffect(() => {
        if (!ready) return;
        let live = true;
        const plan: Plan = JSON.parse(source);
        const check = async () => {
            setFault('');
            try {
                const result = await project(plan);
                if (!live) return;
                setResolved({ key: source, result });
                if (!result.coursesPending && (!plan.exams || result.checked)) return;
            } catch (e) {
                if (!live) return;
                setFault(e instanceof Error ? e.message : '无法核对个人日程。');
            }
            window.addEventListener('online', check, { once: true });
        };
        void check();
        return () => { live = false; window.removeEventListener('online', check); };
    }, [source, ready]);

    const replace = useCallback((next: Local) => {
        if (!ready || account !== owner() || JSON.stringify(read(key)) !== JSON.stringify(data)) throw new Error('日程已变更，请重新核对。');
        write(key, next);
        setIssue('');
    }, [account, data, key, ready]);
    const save = (plan: Plan) => {
        const pending = parts.filter(key => data.pending?.includes(key) || plan[key] !== data.plan[key]);
        replace(data.revision === undefined ? { plan } : { plan, revision: data.revision, pending });
    };
    const exchange = useCallback(async (edit?: { revision: number; changes: ReturnType<typeof changes> | null }) => {
        if (!account || owner() !== account) throw new Error('请先登录当前账号。');
        const { api, requestSession } = await import('../../../platform/client/api');
        if ((await requestSession())?.user.id !== account) throw new Error('登录状态已变化，请重新登录。');
        return api<Remote>('/sync/schedule', { account, term, ...edit });
    }, [account, term]);

    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!account || !ready || data.revision === undefined) return;
        let live = true;
        const timer = window.setTimeout(async () => {
            try {
                const remote = await exchange(data.pending?.length ? { revision: data.revision!, changes: changes(data.plan, data.pending) } : undefined);
                if (!live) return;
                if (data.pending?.length || remote.revision !== data.revision) replace({ plan: remote.plan ?? {}, revision: remote.revision });
                setIssue('');
            } catch (e) { if (live) setIssue(e instanceof Error ? e.message : '同步失败，已保留本机日程。'); }
        }, data.pending?.length ? 700 : 0);
        const refresh = () => setRetry(n => n + 1);
        window.addEventListener('online', refresh);
        window.addEventListener('focus', refresh);
        return () => { live = false; clearTimeout(timer); window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
    }, [account, data, exchange, ready, replace, retry]);

    return { plan, account, issue, fault: storageFault || fault, save, exchange, enabled: data.revision !== undefined,
        pending: Boolean(data.pending?.length), ready: ready && resolved?.key === source,
        rows: ready && resolved?.key === source ? resolved.result : empty,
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
