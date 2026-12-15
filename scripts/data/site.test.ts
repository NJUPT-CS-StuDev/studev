import { afterAll, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareSite, v5SiteHeaders } from './site';
import { v5PublishMode } from './channel-v5';
import {
    CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH,
    campusPointer, validV5Release,
} from '../../web/campus/world/release';
import { v5Fixture } from './test-v5-fixture';

const workspaces: string[] = [];
afterAll(async () => { await Promise.all(workspaces.map(path => rm(path, { recursive: true, force: true }))); });
const put = async (d: string, p: string, bytes: Buffer | string) => {
    const file = join(d, p);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, bytes);
};
async function sample() {
    const base = await mkdtemp(join(tmpdir(), 'campus-v5-site-'));
    workspaces.push(base);
    const source = join(base, 'source'), out = join(base, 'existing-site');
    const publicRoot = join(source, 'public');
    const { files, snapshot } = v5Fixture('site');
    await put(out, '/index.html', '<title>Host</title>');
    await Promise.all(Object.entries(files).map(([name, data]) => put(publicRoot, name, data)));
    await put(publicRoot, snapshot.base + '/space/should-not-copy.bin', 'not in public inventory');
    await put(publicRoot, '/campus-release.json', 'a generator must not copy this');
    return { source, out, files, snapshot };
}

it('adds only the published inventory and preserves unrelated files', async () => {
    const { source, out, files, snapshot } = await sample();
    await prepareSite(out, snapshot, source);
    await prepareSite(out, snapshot, source);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toBe('<title>Host</title>');
    await expect(stat(join(out, 'campus-release.json'))).rejects.toMatchObject({ code: 'ENOENT' });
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
    const { source, out, snapshot } = await sample();
    await expect(prepareSite(out, { ...snapshot, version: 'r4' }, source)).rejects.toThrow('v5 requires');
    await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, '/space/m1/仙林/network.json'] }, source)).rejects.toThrow('invalid v5 resource');
    await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, snapshot.map_base + '/../../app-release.json'] }, source)).rejects.toThrow('invalid v5 resource');
    for (const name of ['models.json', 'models.bin.gzip', 'basemap.pmtiles', 'style.json', 'indoor.json']) {
        await expect(prepareSite(out, { ...snapshot, all: [...snapshot.all, snapshot.map_base + '/仙林/' + name] }, source)).rejects.toThrow('unexpected v5 map asset');
    }
    await expect(prepareSite(out, { ...snapshot, core: snapshot.core.slice(1) }, source)).rejects.toThrow('omitted a required map');
    await put(out, snapshot.map_base + '/仙林/model.json', 'different');
    await expect(prepareSite(out, snapshot, source)).rejects.toThrow('immutable resource already has different bytes');
    expect(await readFile(join(out, 'index.html'), 'utf8')).toBe('<title>Host</title>');
    for (const path of [CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH]) await expect(stat(join(out, path))).rejects.toMatchObject({ code: 'ENOENT' });
});


it('defines one explicit staging or verification mode at a time', () => {
    expect(v5PublishMode([])).toBe('publish');
    expect(() => v5PublishMode(['--deploy'])).toThrow('not multiple modes');
    expect(() => v5PublishMode(['--prepare-only', '--verify-only'])).toThrow('not multiple modes');
    expect(v5PublishMode(['--prepare-only'])).toBe('prepare');
    expect(v5PublishMode(['--verify-only'])).toBe('verify');
});
