import { accountId as owner } from '../../../platform/owner';
import { useSyncExternalStore, useEffect, useMemo, useState } from 'react';
import { empty, type Plan, type Projection } from '@/world/plan';
import { project } from './reader';
import { useSource } from '@/app/useSource';
import { academicData } from '@/world/data';
import { accountSync, startSync } from '@/world/sync';
import { edited, planKey, readPlan, savePlan, type LocalPlan } from '@/world/planStore';
import { sync as messages } from '../../../../design/strings.json';

const blank: LocalPlan = { plan: {} };

/** The local projection is immediately available. A catalog arriving later
 * can improve a match but cannot replace another user's data or block import. */
export function useProjection(term: string, plan?: Plan, classId?: string) {
    const { examsPublished, loadExams, loadExamRecord, loadMeetings, loadClassExams } = academicData(term || undefined);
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
    const [storageFault, setStorageFault] = useState('');
    const { account, key, data } = current;
    const ready = Boolean(term && key === planKey(account, term));
    const plan = ready ? data.plan : blank.plan;
    useEffect(() => {
        if (!term) return;
        const refresh = () => {
            const account = owner(), key = planKey(account, term);
            try {
                const data = readPlan(key);
                setCurrent(previous => previous.key === key && JSON.stringify(previous.data) === JSON.stringify(data) ? previous : { key, account, data });
                setStorageFault('');
            } catch {
                setCurrent({ key: '', account, data: blank });
                setStorageFault('本机个人日程不可读，原有内容已保留。请检查浏览器的网站存储权限。');
            }
        };
        refresh();
        const events = [edited, 'storage', 'studev:account'];
        events.forEach(e => window.addEventListener(e, refresh));
        return () => events.forEach(e => window.removeEventListener(e, refresh));
    }, [term]);
    const projection = useProjection(term, plan, classId);
    useEffect(startSync, []);
    const session = useSyncExternalStore(accountSync.subscribe, accountSync.current, accountSync.server);
    const active = session?.account === account ? session : undefined;
    const state = active?.status ?? 'off';
    const enabled = state !== 'off';
    const save = (next: Plan) => {
        if (!ready || account !== owner()) throw new Error('日程已变更，请重新核对。');
        savePlan(key, data, next);
    };
    return { term: term || undefined, plan, account, enabled, state, status: messages[state],
        conflict: active?.conflict, activity: active?.activity,
        issue: state === 'conflict' ? '有日程修改需要核对' : state === 'error' ? messages.error : '',
        canClear: !!data.revision && !!Object.keys(plan).length && state === 'ok',
        fault: storageFault || projection.error, save, ready: ready && projection.ready, rows: projection.rows,
    };
}
export type Personal = ReturnType<typeof usePersonal>;
