import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeachingMeeting } from '@/world/facts';
import { academicData } from '@/world/data';
const { timetablePublished } = academicData();
import { selected, remember, selectGroup } from './selected';

afterEach(() => vi.unstubAllGlobals());

it.runIf(timetablePublished)('remembers whole public teaching groups locally, including when a directory disappears between sessions', async () => {
    const release = JSON.parse(await readFile('.data/campus-release.json', 'utf8'));
    const term = release.teaching;
    const all: TeachingMeeting[] = JSON.parse(await readFile('public' + release.base + '/teaching/' + term + '/meetings.json', 'utf8'));
    const ids = [all[0]!.teaching_class.id, all.find(m => m.teaching_class.id !== all[0]!.teaching_class.id)!.teaching_class.id];
    const groups = ids.map(id => all.filter(m => m.teaching_class.id === id));
    const store = new Map<string, string>();
    const localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
    };
    vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
    vi.stubGlobal('localStorage', localStorage);
    for (const group of groups) selectGroup(term, group);
    expect(JSON.parse(store.get('studev_prefs')!).timetable[term]).toEqual({ added: ids, hidden: [] });
    expect(selected(term, '', ids)).toEqual({ rows: [...groups[1]!, ...groups[0]!], saved: true, missing: false });
    expect(selected(term, 'other', ids).rows).toHaveLength(0);
    expect(selected('other', '', ids).rows).toHaveLength(0);
    const moved = { ...all[0]!, location: '新教室' };
    const updated = selected(term, '', ids, [moved]);
    expect(updated.rows).toEqual([moved, ...groups[1]!]);
    expect(updated.saved).toBe(true);
    remember(term, '', updated.rows);
    expect(selected(term, '', ids).rows).toEqual(updated.rows);
    expect(selected(term, '', ids, all).saved).toBe(false);
    remember(term, '', []);
    expect(selected(term, '', ids)).toEqual({ rows: [], saved: false, missing: true });
});
