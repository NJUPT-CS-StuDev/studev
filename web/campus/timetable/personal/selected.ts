import { accountId, localKey } from '../../../platform/owner';
import { meetings } from '@/world/data';
import type { TeachingMeeting } from '@/world/facts';
import { readPreferences, updateTimetableEdits } from '@/world/preferences';

// Only teaching-group ids sync. A device remembers the public meetings of
// each group it actually saw, never a partial merge of old and new weeks.
const key = (term: string, account: string) => localKey('studev_selected:' + term, account);
function read(term: string, account: string): TeachingMeeting[] {
    try { return meetings(JSON.parse(localStorage.getItem(key(term, account)) ?? '[]')); }
    catch { return []; }
}

export function selected(term: string, account: string, ids: string[], catalog?: TeachingMeeting[]) {
    const wanted = new Set(ids);
    const current = wanted.size ? catalog?.filter(m => wanted.has(m.teaching_class.id)) ?? [] : [];
    for (const row of current) wanted.delete(row.teaching_class.id);
    const saved = wanted.size ? read(term, account).filter(m => wanted.has(m.teaching_class.id)) : [];
    for (const row of saved) wanted.delete(row.teaching_class.id);
    return { rows: [...current, ...saved], saved: saved.length > 0, missing: wanted.size > 0 };
}

export function remember(term: string, account: string, rows: TeachingMeeting[]) {
    if (account !== accountId()) return;
    const name = key(term, account);
    if (!rows.length) localStorage.removeItem(name);
    else {
        const value = JSON.stringify(rows);
        if (localStorage.getItem(name) !== value) localStorage.setItem(name, value);
    }
}

export function selectGroup(term: string, group: TeachingMeeting[]) {
    const id = group[0]!.teaching_class.id;
    const account = accountId();
    updateTimetableEdits(term, edits => {
        const added = [...new Set([...edits.added, id])];
        remember(term, account, selected(term, account, added, group).rows);
        return { ...edits, added, hidden: edits.hidden.filter(value => value !== id) };
    });
    if (!readPreferences(account).timetable?.[term]?.added.includes(id)) throw new Error('选课未保存');
}
