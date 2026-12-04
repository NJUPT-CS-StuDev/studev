import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { appendFrozen45, captureFrozen45, checkFrozen45Locators, verifyFrozen45 } from './frozen-45';
import { legacyFixture, startSite } from './test-frozen-45';

const pending: (() => Promise<void>)[] = [];
afterEach(async () => { while (pending.length) await pending.pop()!(); });
async function work() {
    const base = await mkdtemp(join(tmpdir(), 'studev-freeze-'));
    pending.push(() => rm(base, { recursive: true, force: true }));
    const instance = await startSite();
    pending.push(instance.close);
    return { base, directory: join(base, 'exact-legacy'), ...instance };
}
it('freezes the complete same-origin inventory once with exact locator and raw asset bytes', async () => {
    const { directory, origin, requests, fixture } = await work();
    const manifest = await captureFrozen45(directory, origin);
    const expected = { ...fixture.roots, ...fixture.files };
    expect(manifest.files.map(item => item.path)).toEqual(Object.keys(expected).sort());
    expect((await verifyFrozen45(directory, origin)).manifest).toEqual(manifest);
    for (const [path, value] of Object.entries(expected)) expect(await readFile(join(directory, 'site', path))).toEqual(Buffer.from(value));
    expect(requests.every(row => row.encoding === 'identity' && row.cache === 'no-cache')).toBe(true);
    expect(requests.some(row => row.path === '/app-release.json')).toBe(false);
    const count = requests.length;
    await expect(captureFrozen45(directory, origin)).rejects.toThrow('already exists');
    expect(requests).toHaveLength(count);
});

it('checks only the live legacy locators against an approved manifest without staging or publishing', async () => {
    const { base, directory, origin, requests, change, fixture } = await work();
    await captureFrozen45(directory, origin);
    const file = join(directory, 'manifest.json');
    const sha = createHash('sha256').update(await readFile(file)).digest('hex');
    requests.length = 0;
    await expect(checkFrozen45Locators(file, origin, '0'.repeat(64))).rejects.toThrow('approved digest');
    expect(requests).toHaveLength(0);
    await checkFrozen45Locators(file, origin, sha);
    expect(requests.map(row => row.path)).toEqual(['/campus-release.json', '/campus-pointer.json']);
    change(path => path === '/campus-pointer.json' ? { value: fixture.roots[path] + ' ' } : undefined);
    await expect(checkFrozen45Locators(file, origin, sha)).rejects.toThrow('no longer matches');
    expect(await readdir(base)).toEqual(['exact-legacy']);
});

it.each(['redirect', 'transformed', 'stale locator', 'incomplete references'] as const)('rejects %s with no completed snapshot', async issue => {
    const { base, directory, origin, requests, change, fixture } = await work();
    if (issue === 'redirect') change(path => path === fixture.release.all[0] ? { value: '', status: 302, headers: { location: '/app-release.json' } } : undefined);
    if (issue === 'transformed') change(path => path === fixture.release.all[0] ? { headers: { 'Content-Encoding': 'gzip' } } : undefined);
    if (issue === 'stale locator') change((path, reads) => path === '/campus-release.json' && reads > 1 ? { value: fixture.roots[path] + ' ' } : undefined);
    if (issue === 'incomplete references') {
        const damaged = { ...fixture.release, all: fixture.release.all.filter(path => !path.endsWith('#乙.md')), bytes: undefined };
        change(path => path === '/campus-release.json' ? { value: JSON.stringify(damaged) } : undefined);
    }
    await expect(captureFrozen45(directory, origin)).rejects.toThrow({
        redirect: 'same-origin identity HTTP 200', transformed: 'same-origin identity HTTP 200',
        'stale locator': 'legacy release changed', 'incomplete references': 'missing frozen 4.5 reference',
    }[issue]);
    expect(await readdir(base)).toEqual([]);
    expect(requests.some(row => row.path === '/app-release.json')).toBe(false);
});

it('fails on changed, unlisted or aliased local files and on overlapping upload paths', async () => {
    const { base, directory, origin, fixture } = await work();
    await captureFrozen45(directory, origin);
    const frozen = await verifyFrozen45(directory, origin);
    const staged = join(base, 'v5');
    await mkdir(staged);
    await copyFile(join(frozen.site, 'campus-release.json'), join(staged, 'campus-release.json'));
    await expect(appendFrozen45(staged, frozen)).rejects.toThrow('paths overlap');
    const first = fixture.release.all[0]!;
    const file = join(frozen.site, first);
    const start = await readFile(file);
    await writeFile(file, Buffer.alloc(start.length, 32));
    await expect(verifyFrozen45(directory, origin)).rejects.toThrow('bytes changed');
    await writeFile(file, start);
    await writeFile(join(frozen.site, 'unlisted.json'), '{}');
    await expect(verifyFrozen45(directory, origin)).rejects.toThrow('unlisted files');
    await rm(join(frozen.site, 'unlisted.json'));
    const knowledge = join(frozen.site, fixture.pointer.knowledge_base);
    await rm(knowledge, { recursive: true });
    await symlink(staged, knowledge, 'junction');
    await expect(verifyFrozen45(directory, origin)).rejects.toThrow('non-regular file');
});
