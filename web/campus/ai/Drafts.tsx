import { useState } from 'react';
import { Button } from '@hicancan/linen-ui';
import { assistant as copy } from '../../../design/strings.json';
import { dayWord, hm } from '@/world/time';
import type { TaskProposal } from '@/world/tools';

export type Proposal = TaskProposal & { key: string; call: string; saved?: boolean };

function details({ task, changes }: Proposal, today: string) {
    const parts: string[] = [];
    if (task.date) parts.push(`${dayWord(task.date, today)} ${hm(task.start!)}${task.end !== undefined ? '–' + hm(task.end) : ''}`);
    else if (changes?.clearPlan) parts.push(copy.draftClearPlan);
    if (task.due) parts.push(`${dayWord(task.due.date, today)}${task.due.time !== undefined ? ' ' + hm(task.due.time) : ''} 截止`);
    else if (changes?.clearDue) parts.push(copy.draftClearDue);
    if (changes?.done !== undefined) parts.push(changes.done ? copy.draftDone : copy.draftReopen);
    if (changes?.note) parts.push(task.note ? copy.draftNote.replace('{note}', () => task.note!) : copy.draftClearNote);
    return parts.join(' · ');
}

export function Drafts({ drafts, today, onSave, onDrop }: {
    drafts: Proposal[]; today: string; onSave: (items: Proposal[]) => string; onDrop: (key: string) => void;
}) {
    const [excluded, setExcluded] = useState<string[]>([]);
    const [error, setError] = useState('');
    const open = drafts.filter(item => !item.saved);
    const chosen = open.filter(item => !excluded.includes(item.key));
    const changes = chosen.some(item => item.id);
    const button = chosen.length === open.length
        ? (changes ? copy.draftSaveAll : copy.draftAddAll)
        : (changes ? copy.draftSaveSome : copy.draftAddSome).replace('{count}', String(chosen.length));
    return <div className="ai-drafts">
        <h3>{open.length ? `待确认 · ${open.length} 项待办` : copy.draftSaved.replace('{count}', String(drafts.length))}</h3>
        {drafts.map(item => <div key={item.key} className={`ai-draft ${item.saved ? 'saved' : ''}`}>
            <label>
                {item.saved ? <span className="tcheck on" aria-label="已保存" /> :
                    <input type="checkbox" checked={!excluded.includes(item.key)} onChange={event => {
                        setError('');
                        setExcluded(event.target.checked ? excluded.filter(key => key !== item.key) : [...excluded, item.key]);
                    }} />}
                <span className="ai-draft-main">
                    <b>{item.id ? copy.draftUpdate : copy.draftNew} · {item.changes?.title && item.changes.title + ' → '}{item.task.title}</b>
                    <small>{details(item, today)}</small>
                </span>
            </label>
            {!item.saved && <Button variant="text" aria-label={`移除草稿 ${item.task.title}`} onClick={() => { setError(''); onDrop(item.key); }}>移除</Button>}
        </div>)}
        {error && <p role="alert" className="ai-error">{error}</p>}
        {open.length > 0 && <div className="btns">
            <Button variant="primary" disabled={!chosen.length} onClick={() => setError(onSave(chosen))}>{button}</Button>
        </div>}
    </div>;
}
