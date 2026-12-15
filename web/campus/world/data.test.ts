import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { academicData, loadRoomDay } from './data';
import { DATA_RELEASE } from './config';
const { examsPublished, loadClasses, loadClassExams, loadClassMeetings, loadExamRecord, loadExams, loadMeetings, timetablePublished } = academicData(DATA_RELEASE.teaching);
import { fetchJson } from './fetch';

it('retries a failed room-day read and retains the real published result', async () => {
    const release = JSON.parse(await readFile('.data/campus-release.json', 'utf8'));
    const folder = join('public', release.base, 'rooms', release.rooms);
    const day = (await readdir(folder).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
    })).find(file => file.endsWith('.json'));
    const date = day ? day.slice(0, -5) : (JSON.parse(await readFile(join(folder, '..', 'index.json'), 'utf8'))).weeks[0].start;
    const actual = day ? JSON.parse(await readFile(join(folder, day), 'utf8')) : null;
    let attempts = 0;
    const fetch = vi.fn(async (input: string) => {
        const path = new URL(input, 'https://data.example').pathname;
        if (path.endsWith(`/${date}.json`)) {
            if (attempts++ === 0) return new Response(null, { status: 503 });
            if (!day) return new Response(null, { status: 404 });
        }
        return new Response(await readFile(join('public', decodeURIComponent(path)), 'utf8'));
    });
    vi.stubGlobal('fetch', fetch);
    try {
        await expect(loadRoomDay(date)).rejects.toThrow('503');
        expect(await loadRoomDay(date)).toEqual(actual);
        expect(await loadRoomDay(date)).toEqual(actual);
        expect(attempts).toBe(2);
    } finally { vi.unstubAllGlobals(); }
});

it('keeps caller cancellation when a bounded fact request is in flight', async () => {
    vi.stubGlobal('fetch', (_: string, options: RequestInit) => new Promise((_, reject) => {
        const signal = options.signal!;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    const caller = new AbortController(), reason = new DOMException('Reader left this page', 'AbortError');
    try {
        const loading = fetchJson('https://data.example/facts.json', { signal: caller.signal });
        caller.abort(reason);
        await expect(loading).rejects.toBe(reason);
    } finally { vi.unstubAllGlobals(); }
});

it('shares each class exam file between the calendar and change log, retrying a failed read', async () => {
    const release = JSON.parse(await readFile('.data/campus-release.json', 'utf8'));
    if (!examsPublished) {
        expect(await loadExams()).toEqual([]);
        expect((await loadExamRecord(null)).checked).toBeNull();
        return;
    }
    const root = `${release.base}/exams/${release.exams}`;
    const index = JSON.parse(await readFile(join('public', root, 'index.json'), 'utf8'));
    const [id, other = id] = index.classes;
    if (!id) {
        vi.stubGlobal('fetch', async () => Response.json(index));
        try { expect(await loadClassExams('UNLISTED-CLASS')).toEqual([]); }
        finally { vi.unstubAllGlobals(); }
        return;
    }
    const path = (value: string) => `${root}/classes/${encodeURIComponent(value)}.json`;
    const attempts = new Map<string, number>();
    vi.stubGlobal('fetch', async (input: string) => {
        const pathname = new URL(input, 'https://data.example').pathname;
        const count = (attempts.get(pathname) ?? 0) + 1;
        attempts.set(pathname, count);
        if (pathname === path(id) && count === 1) return new Response(null, { status: 503 });
        return new Response(await readFile(join('public', decodeURIComponent(pathname)), 'utf8'));
    });
    try {
        expect((await Promise.allSettled([loadClassExams(id), loadExamRecord(id)])).map(value => value.status))
            .toEqual(['rejected', 'rejected']);
        expect(attempts.get(path(id))).toBe(1);
        const [exams, record, next] = await Promise.all([loadClassExams(id), loadExamRecord(id), loadClassExams(other)]);
        const actual = JSON.parse(await readFile(join('public', path(id)), 'utf8'));
        expect(exams).toEqual(actual.exams);
        expect(record.changes).toEqual(actual.changes);
        expect(next).toEqual(JSON.parse(await readFile(join('public', path(other)), 'utf8')).exams);
        expect(await loadClassExams('UNLISTED-CLASS')).toEqual([]);
        expect((await loadExamRecord('UNLISTED-CLASS')).changes).toEqual([]);
        expect(attempts.get(path(id))).toBe(2);
        if (id !== other) expect(attempts.get(path(other))).toBe(1);
        expect(attempts.get(path('UNLISTED-CLASS'))).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
});

it('reads an unvisited class from each saved semester without manufacturing exam history', async () => {
    vi.resetModules();
    const { DATA_RELEASE, SCHOOL_YEAR } = await import('./config');
    const { academicData } = await import('./data');
    const local = (url: string) => join('public', decodeURIComponent(new URL(url, 'https://data.example').pathname));
    const read = async (path: string) => JSON.parse(await readFile(local(path), 'utf8'));
    vi.stubGlobal('fetch', async (url: string) => {
        if (url.includes('/classes/')) throw new TypeError('Failed to fetch');
        return new Response(await readFile(local(url), 'utf8'));
    });
    try {
        for (const { term, exams, labs } of SCHOOL_YEAR) {
            const data = academicData(term.term);
            const folder = (kind: string) => `${DATA_RELEASE.base}/${kind}/${term.term}`;
            const file = (kind: string, id: string) => read(`${folder(kind)}/classes/${encodeURIComponent(id)}.json`);
            if (data.timetablePublished) {
                const classes = await data.loadClasses();
                const id = classes.find(c => c.id === 'B240402')?.id ?? classes[0]?.id;
                if (id) expect(await data.loadClassMeetings(id)).toEqual((await file('teaching', id)).meetings);
                await expect(data.loadClassMeetings('UNLISTED-CLASS')).rejects.toThrow('未找到这个班级');
            }
            if (exams) {
                const [id] = (await read(`${folder('exams')}/index.json`)).classes;
                if (id) {
                    expect(await data.loadClassExams(id)).toEqual((await file('exams', id)).exams);
                    await expect(data.loadExamRecord(id)).rejects.toThrow('无法连接校园数据服务');
                }
            }
            if (labs) {
                const [id] = (await read(`${folder('labs')}/index.json`)).classes;
                if (id) expect(await data.loadClassLabs(id)).toEqual((await file('labs', id)).labs);
            }
        }
    } finally { vi.unstubAllGlobals(); }
});

it.runIf(!timetablePublished)('does not request unpublished timetable paths or present them as empty', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
        for (const read of [loadClasses, loadMeetings, () => loadClassMeetings('B240402')]) {
            await expect(read()).rejects.toThrow('班级课表');
        }
        expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
});
