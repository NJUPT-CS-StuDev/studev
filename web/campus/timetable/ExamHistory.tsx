import { useState } from 'react';
import type { ExamRecord } from '@/world/data';
import type { ExamSource } from '@/world/facts';
import { CHANGE_NAMES, changeLines, examFileName, examHistory, examImpact, examTime, examVersionSeen, examVersionTime, historyGroups } from '@/world/exams';
import { courseName } from '@/world/names';

export function ExamSources({ files }: { files: ExamSource[] }) {
    const groups = new Map<string, ExamSource[]>();
    for (const source of files) groups.set(source.notice, [...(groups.get(source.notice) ?? []), source]);
    return <div className="xsources">{[...groups].map(([notice, adopted]) => {
        const first = adopted[0]!;
        const attachments = new Map<string, number>();
        for (const source of adopted) if (source.url && source.url !== notice) attachments.set(source.url, (attachments.get(source.url) ?? 0) + 1);
        return <div className="xsource-group" key={notice}>
            <a className="xsource-notice" href={notice} target="_blank" rel="noreferrer" aria-label={`官方公告：${first.title || '考试安排'}`}>
                <span>{first.title || '官方公告'} <span aria-hidden="true">↗</span></span>
                {first.published && <small>{examTime(first.published.slice(0, 10))} 官方发布</small>}
            </a>
            <ul className="xsource-files">{adopted.map(source => <li data-exam-file={source.file} key={source.file}>
                {attachments.get(source.url) === 1
                    ? <a href={source.url} target="_blank" rel="noreferrer" aria-label={`官方附件：${examFileName(source.file)}`}>{examFileName(source.file)} <span aria-hidden="true">↗</span></a>
                    : <span>{examFileName(source.file)}</span>}
            </li>)}{[...attachments].filter(([, count]) => count > 1).map(([url]) => <li key={url}><a href={url} target="_blank" rel="noreferrer">官方附件 <span aria-hidden="true">↗</span></a></li>)}</ul>
        </div>;
    })}</div>;
}

/** A single, truthful version spine; viewing history never changes which version is current. */
export function ExamHistory({ record }: { record: ExamRecord }) {
    const versions = examHistory(record);
    const latest = versions[0];
    const [chosen, choose] = useState<{ record: ExamRecord; id: string } | null>(null);
    const selected = chosen?.record === record && versions.some(version => version.id === chosen.id) ? chosen.id : undefined;
    const [expanded, expand] = useState<Set<string>>(() => new Set());
    const groups = historyGroups(versions);
    const changeTypes = Object.keys(CHANGE_NAMES) as (keyof typeof CHANGE_NAMES)[];
    const edition = (version: typeof versions[number]) => {
        const current = version === latest;
        const open = version.id === selected;
        const counts = changeTypes.map(kind => ({ kind, n: version.changes.filter(c => c.change === kind).length })).filter(c => c.n);
        const kind = counts.length > 1 ? 'changed' : counts[0]?.kind ?? (version.baseline ? 'baseline' : 'quiet');
        return <li className={['xversion', kind, current && 'current', open && 'selected'].filter(Boolean).join(' ')} data-exam-version={version.id} key={version.id}>
            <span className="xversion-node" aria-hidden="true" />
            <div className="xversion-card">
                <button className="xversion-head linen-disclosure" aria-expanded={open} onClick={() => choose(open ? null : { record, id: version.id })}>
                    <span>
                        <strong>{examVersionTime(version)}</strong>{current && <span className="xcurrent">当前版本</span>}
                        <small>{counts.length ? counts.map(({ kind, n }) => <span className={'ximpact ' + kind} key={kind}>{CHANGE_NAMES[kind]} {n} 门</span>) : examImpact(version.baseline, version.changes)}
                            {version.observed && <> · {examVersionSeen(version)}</>}</small>
                    </span>
                </button>
                {open && <div className="xversion-detail">
                    {version.changes.length > 0 && <section><h4>对本班的影响</h4>{version.changes.map((change, at) => <div key={at} className="xchange">
                        <span className={`xk ${change.change}`}>{CHANGE_NAMES[change.change]}</span>
                        <span className="m">{courseName(change.course.name)}{changeLines(change).map(text => <small key={text}>{text}</small>)}</span>
                    </div>)}</section>}
                    <section><h4>学校发布的文件 <small>{version.files.length} 份</small></h4><ExamSources files={version.files} /></section>
                </div>}
            </div>
        </li>;
    };
    const affected = versions.filter(version => version.changes.length > 0).length;
    return <div className="xtrust">
        {record.checked && <p>公开考表核对时间 · {examTime(record.checked)}</p>}
        <h3 className="xhistory-title">班级考表更新记录 <small>{versions.length} 版{affected > 0 ? ` · ${affected} 次影响本班` : ''}</small></h3>
        <ol className="xversions">{groups.flatMap(group => {
            const first = group[0]!;
            if (group.length === 1) return [edition(first)];
            const open = expanded.has(first.id);
            const dates = [...new Set([group.at(-1)!, first].map(v => examTime(v.published)))].join(' – ');
            return [<li key={'group/' + first.id} className="xversion xgap">
                <span className="xversion-node" aria-hidden="true" />
                <button className="xversion-head linen-disclosure" aria-expanded={open} onClick={() => {
                    const next = new Set(expanded);
                    if (open) {
                        next.delete(first.id);
                        if (group.some(v => v.id === selected)) choose(null);
                    } else next.add(first.id);
                    expand(next);
                }}><span>{dates}<span className="xgap-count">{group.length} 版未记录本班变动</span></span></button>
            </li>, ...(open ? group.map(edition) : [])];
        })}</ol>
    </div>;
}
