import { requestConfirmation } from '@hicancan/linen-ui';
import { termLabel } from '@/world/semester';
import { Row } from '@hicancan/linen-ui';
import { accountSync, type SyncActivity } from '@/world/sync';
import { sync as words } from '../../../../design/strings.json';
import { type Plan, when } from '@/world/plan';
import type { Personal } from './usePersonal';

function Activity({ receipt }: { receipt?: SyncActivity }) {
    if (!receipt) return null;
    return <p className="sync-change">{words.latest} · <time dateTime={receipt.at}>{when(receipt.at)}</time><br />
        {receipt.client && words[receipt.client] + ' · '}{receipt.actions.map(action => words[action]).join('，')}</p>;
}

type LabelRows = (plan: Plan, kind: 'exams' | 'courses') => string[];
function Comparison({ plan, fields, labels }: { plan: Plan; fields: (keyof Plan)[]; labels: LabelRows }) {
    return fields.map(key => {
        const rows = key === 'last' ? Object.values(plan.last ?? {}).map(end => end.name + ' · ' + end.date + ' 第 ' + end.period + ' 节')
            : key === 'labs' ? (plan.labs?.rows ?? []).map(l => [l.date, l.start, l.course.name, l.project, l.location].join(' · ')) : labels(plan, key);
        const skipped = key === 'exams' && plan.exams?.skip?.length;
        if (skipped) rows.push('不参加 ' + skipped + ' 场');
        return <div key={key}><b>{{ courses: '个人课表', exams: '考试安排', labs: '实验安排', last: '提前结课' }[key]}</b>
            {rows.length ? rows.map((line, i) => <p key={i}>{line}</p>) : <p>{words.empty}</p>}</div>;
    });
}

export function ScheduleSync({ personal, run, busy, labels }: {
    personal: Personal; busy: boolean; run: (act: () => void | Promise<void>) => Promise<void>; labels: LabelRows;
}) {
    const { account, enabled, status, state, activity, conflict: decision, term } = personal;
    const conflict = decision?.reply;
    const selected = (text: string) => text.replace('{term}', termLabel(term!));
    if (!account) return <>
        <p>{words.guest}</p>
        <a className="text-action" href="/login/">{words.login}</a>
    </>;
    const choose = (choice: 'mine' | 'theirs') => run(async () => {
        if (await requestConfirmation({
            title: termLabel(decision!.term) + ' · ' + words[choice] + '？', detail: words.resolveBody,
            accept: words[choice], cancel: '取消',
        })) await accountSync.resolve(choice);
    });
    const locked = busy || !personal.ready;
    return <>
        <Row title={words.toggle} checked={enabled} disabled={locked} onClick={() => run(() => accountSync.toggle(account, !enabled))} />
        <section className="sync-section">
            {enabled ? <>
                <header role="status"><b>{status}</b></header>
                <Activity receipt={activity} />
            </> : <p>{words.scope}{words.files}</p>}
            {(state === 'error' || state === 'offline') && <>
                <p>{words.failed}</p><button className="text-action" disabled={locked} onClick={accountSync.retry}>{words.retry}</button>
            </>}
            {decision && conflict?.conflicts && <>
                <p role="alert">{termLabel(decision.term)} · {words.mismatch}</p>
                <div className="sync-compare">
                    <section><h4>{words.thisDevice}</h4><Comparison plan={decision.local.plan} fields={conflict.conflicts} labels={labels} /></section>
                    <section><h4>{words.other}</h4><Comparison plan={conflict.plan ?? {}} fields={conflict.conflicts} labels={labels} /></section>
                </div>
                <div className="personal-actions">
                    <button className="ib" disabled={locked || state !== 'conflict'} onClick={() => choose('mine')}>{words.mine}</button>
                    <button className="ib" disabled={locked || state !== 'conflict'} onClick={() => choose('theirs')}>{words.theirs}</button>
                </div>
            </>}
        </section>
        {enabled && <details className="sync-options">
            <summary>{words.options}</summary>
            <p>{words.scope}{words.files}</p><p>{words.stopped}</p>
            {term && personal.canClear && <button className="text-action danger" disabled={locked} onClick={() =>
                run(async () => {
                    if (await requestConfirmation({
                        title: selected(words.clearTitle), detail: words.clearBody,
                        accept: '移除', cancel: '取消', destructive: true,
                    })) await accountSync.clear(term);
                })}>
                {selected(words.clearCloud)}
            </button>}
        </details>}
    </>;
}
