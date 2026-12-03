import { afterAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareSite, v5SiteHeaders } from './site';
import { v5PublishMode } from './channel-v5';
import {
    CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, LEGACY_CAMPUS_POINTER_PATH, LEGACY_CAMPUS_RELEASE_PATH,
    campusPointer, validV5Release,
} from '../../src/campus/world/release';
import { FORMATS } from '../../src/campus/world/formats';
import { v5Fixture } from './test-v5-fixture';

const workspaces: string[] = [];
afterAll(async () => { await Promise.all(workspaces.map(path => rm(path, { recursive: true, force: true }))); });
const put = async (d: string, p: string, bytes: Buffer | string) => {
    const file = join(d, p);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, bytes);
};
const historical = {
    version: 'r4', base: '/data/r4', built_at: '2026-11-17T12:00:00Z', teaching: 'fall', exams: null, labs: null, rooms: 'fall',
    map_version: 'map-v1.0.0', knowledge_version: 'k1', data_version: 'data1', map_base: '/space/m1',
    knowledge_base: '/knowledge/k1', search_base: '/search/s1', texts_base: '/texts/s1',
    formats: { search: FORMATS.search, models: 'models-planes-v1' },
};

async function sample() {
    const base = await mkdtemp(join(tmpdir(), 'campus-v5-site-'));
    workspaces.push(base);
    const source = join(base, 'source'), out = join(base, 'existing-site');
    const publicRoot = join(source, 'public');
    const { files, snapshot } = v5Fixture('site');
    const legacyResources = {
        '/data/r4/calendar.json': '{"old":true}',
        '/space/m1/仙林/entities.json': '[{"id":"仙林"}]',
        '/space/m1/仙林/network.json': '{"format":"wayfind-graph/1"}',
        '/space/m1/仙林/models.bin.gzip': Buffer.from([0, 255, 0]),
        '/knowledge/k1/knowledge.json': '{"old":1}',
        '/search/s1/manifest.json': '{"old":2}',
        '/texts/s1/00.json': '{"old":3}',
    };
    const frozen = { ...legacyResources,
        [LEGACY_CAMPUS_RELEASE_PATH]: JSON.stringify({ ...historical, all: Object.keys(legacyResources), core: ['/space/m1/仙林/network.json'] }, null, 2) + '\r\n',
        [LEGACY_CAMPUS_POINTER_PATH]: JSON.stringify(historical, null, 2) + '\n',
        '/app-release.json': '{ "android": {"versionName":"4.5.0"}, "campus_entry":"https://data.studev.cn/campus-release.json" }\r\n',
        '/edgeone.json': '{"existing":true}', '/index.html': '<title>Old</title>',
    };
    await Promise.all(Object.entries(frozen).map(([name, data]) => put(out, name, data)));
    await Promise.all(Object.entries(files).map(([name, data]) => put(publicRoot, name, data)));
    await put(publicRoot, snapshot.base + '/space/should-not-copy.bin', 'not in public inventory');
    await put(publicRoot, '/campus-release.json', 'a generator must not copy this');
    return { source, out, frozen, legacyResources, files, snapshot };
}

it('adds only v5 entries and inventoried files while preserving the exact full legacy fixture', async () => {
    const { source, out, frozen, legacyResources, files, snapshot } = await sample();
    const createdBefore = new Map(await Promise.all(Object.keys(frozen).map(async path => [path, (await stat(join(out, path))).mtimeMs] as const)));
    await prepareSite(out, snapshot, source);
    await prepareSite(out, snapshot, source);
    for (const [path, expected] of Object.entries(frozen)) {
        expect(await readFile(join(out, path))).toEqual(Buffer.from(expected));
        expect((await stat(join(out, path))).mtimeMs).toBe(createdBefore.get(path));
    }
    const updater = JSON.parse(await readFile(join(out, 'app-release.json'), 'utf8'));
    expect(updater.campus_entry).toBe('https://data.studev.cn/campus-release.json');
    expect(JSON.parse(await readFile(join(out, LEGACY_CAMPUS_RELEASE_PATH), 'utf8')).all).toEqual(Object.keys(legacyResources));
    expect(JSON.parse(await readFile(join(out, CAMPUS_RELEASE_V5_PATH), 'utf8'))).toEqual(snapshot);
    expect(JSON.parse(await readFile(join(out, CAMPUS_POINTER_V5_PATH), 'utf8'))).toEqual(campusPointer(snapshot));
    expect(validV5Release(campusPointer(snapshot))).toBe(true);
    for (const [path, expected] of Object.entries(files)) expect(await readFile(join(out, path))).toEqual(Buffer.from(expected));
    expect(await readdir(join(out, snapshot.base))).toEqual(['rooms']);
    expect(v5SiteHeaders(snapshot).headers.map(rule => rule.source)).toEqual([
        '/data/v5-*', '/space/v5-*', '/knowledge/v5-*', '/search/v5-*', '/texts/v5-*',
        CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH, snapshot.twin.pack.url,
    ]);
});

it('refuses old inputs, namespace escapes and immutable collisions before writing v5 entries', async () => {
    const { source, out, frozen, snapshot } = await sample();
    await expect(prepareSite(out, { ...snapshot, ...historical } as unknown as typeof snapshot, source)).rejects.toThrow('v5 requires');
    await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, '/space/m1/仙林/network.json'] }, source)).rejects.toThrow('invalid v5 resource');
    await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, snapshot.map_base + '/../../app-release.json'] }, source)).rejects.toThrow('invalid v5 resource');
    for (const name of ['models.json', 'models.bin.gzip', 'basemap.pmtiles', 'style.json', 'indoor.json']) {
        await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, snapshot.map_base + '/仙林/' + name] }, source)).rejects.toThrow('unexpected v5 map asset');
    }
    await expect(prepareSite(out, { ...snapshot, core: snapshot.core.slice(1) }, source)).rejects.toThrow('omitted a required map');
    await put(out, snapshot.map_base + '/仙林/model.json', 'different');
    await expect(prepareSite(out, snapshot, source)).rejects.toThrow('immutable resource already has different bytes');
    for (const [path, expected] of Object.entries(frozen)) expect(await readFile(join(out, path))).toEqual(Buffer.from(expected));
    for (const path of [CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH]) await expect(stat(join(out, path))).rejects.toMatchObject({ code: 'ENOENT' });
});


it('has no executable path to an unsafe default complete deployment', () => {
    expect(() => v5PublishMode([])).toThrow('v5 publication is disabled');
    expect(() => v5PublishMode(['--deploy'])).toThrow('v5 publication is disabled');
    expect(() => v5PublishMode(['--prepare-only', '--verify-only'])).toThrow('v5 publication is disabled');
    expect(v5PublishMode(['--prepare-only'])).toBe('prepare');
    expect(v5PublishMode(['--verify-only'])).toBe('verify');
});
