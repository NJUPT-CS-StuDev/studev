import { expect, it, vi } from 'vitest';

vi.mock('../../.data/campus-release.json', async () => {
    const { v5Fixture } = await import('../../scripts/data/test-v5-fixture');
    return { default: v5Fixture('offline').snapshot };
});

const semester = vi.hoisted(() => ({ timetable: true, published: true }));
vi.mock('node:fs/promises', () => ({
    readFile: vi.fn(async (input: string) => JSON.stringify({ term: input.replaceAll('\\', '/').split('/').at(-2), observed_at: semester.timetable ? '2026-12-15T09:02:42Z' : null })),
    readdir: vi.fn(async (input: string) => {
        const path = input.replaceAll('\\', '/');
        const entry = (name: string, directory = false) => ({ name, isDirectory: () => directory });
        if (path.endsWith('/data/v5-offline')) return [entry('calendar.json'), entry('hours.json'), entry('morning-run.json'), entry('rooms', true), entry('teaching', true), entry('labs', true), entry('knowledge', true)];
        if (path.endsWith('/data/v5-offline/rooms')) return [entry('index.json')];
        if (path.endsWith('/data/v5-offline/labs')) return [entry('fall', true)];
        if (path.endsWith('/labs/fall')) return [entry('index.json'), entry('labs.json')];
        if (path.endsWith('/data/v5-offline/teaching')) return [entry('fall', true), entry('spring', true)];
        if (path.endsWith('/teaching/fall') || path.endsWith('/teaching/spring')) return [...(semester.published ? ['classes.json', 'meetings.json'] : []), 'periods.json', 'term.json'].map(name => entry(name));
        if (path.endsWith('/knowledge')) return [entry('duplicate.md')];
        if (path.endsWith('/space/v5-map-offline')) return [entry('仙林', true)];
        if (path.endsWith('/仙林')) return ['entities.json', 'model.json', 'network.json'].map(name => entry(name)).concat(entry('twin', true));
        if (path.endsWith('/twin')) return [entry('manifest.json'), entry('twin.pack')];
        return [entry('resource.bin')];
    }),
    stat: vi.fn(async () => ({ size: 10 })),
}));

import { offlineRelease } from './release';

it('names separate immutable component files, with the offline map and timetable catalogues in the core, and keeps app metadata outside the data pointer', async () => {
    const result = await offlineRelease();
    expect(result.core).toEqual([
        '/space/v5-map-offline/仙林/entities.json', '/space/v5-map-offline/仙林/model.json',
        '/space/v5-map-offline/仙林/network.json', '/space/v5-map-offline/仙林/twin/manifest.json',
        '/space/v5-map-offline/仙林/twin/twin.pack',
        '/data/v5-offline/hours.json', '/data/v5-offline/calendar.json', '/data/v5-offline/rooms/index.json',
        '/data/v5-offline/morning-run.json', '/data/v5-offline/teaching/fall/term.json', '/data/v5-offline/teaching/fall/periods.json',
        '/data/v5-offline/teaching/fall/classes.json', '/data/v5-offline/teaching/fall/meetings.json',
        '/data/v5-offline/labs/fall/index.json', '/data/v5-offline/labs/fall/labs.json',
        '/data/v5-offline/teaching/spring/term.json', '/data/v5-offline/teaching/spring/periods.json',
        '/data/v5-offline/teaching/spring/classes.json', '/data/v5-offline/teaching/spring/meetings.json',
    ]);
    expect(result.all).toEqual([
        '/data/v5-offline/calendar.json', '/data/v5-offline/hours.json', '/data/v5-offline/morning-run.json', '/data/v5-offline/rooms/index.json',
        '/data/v5-offline/teaching/fall/classes.json', '/data/v5-offline/teaching/fall/meetings.json',
        '/data/v5-offline/teaching/fall/periods.json', '/data/v5-offline/teaching/fall/term.json',
        '/data/v5-offline/teaching/spring/classes.json', '/data/v5-offline/teaching/spring/meetings.json',
        '/data/v5-offline/teaching/spring/periods.json', '/data/v5-offline/teaching/spring/term.json',
        '/data/v5-offline/labs/fall/index.json', '/data/v5-offline/labs/fall/labs.json',
        ...result.core.slice(0, 5),
        '/knowledge/v5-k1/resource.bin', '/search/v5-s1/resource.bin', '/texts/v5-s1/resource.bin',
    ]);
    expect(result.bytes).toBe(220);
    expect(result).not.toHaveProperty('android');
    expect(result.all.some(path => path.includes('duplicate'))).toBe(false);
});


it('requires both roster files for an observed timetable and only the clock when no roster was published', async () => {
    semester.published = false;
    try {
        await expect(offlineRelease()).rejects.toThrow('missing offline facts');
        semester.timetable = false;
        const { core } = await offlineRelease();
        expect(core.filter(path => path.includes('/teaching/'))).toEqual([
            '/data/v5-offline/teaching/fall/term.json', '/data/v5-offline/teaching/fall/periods.json',
            '/data/v5-offline/teaching/spring/term.json', '/data/v5-offline/teaching/spring/periods.json',
        ]);
    } finally {
        semester.timetable = true;
        semester.published = true;
    }
});
