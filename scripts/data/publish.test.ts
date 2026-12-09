import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { captureStableLegacy45 } from './frozen-45';
import { publishFullV5 } from './publish';
import { startSite } from './test-frozen-45';
import { v5Fixture } from './test-v5-fixture';
import { assetReceipt } from './twin';

const pending: (() => Promise<void>)[] = [];
afterEach(async () => { while (pending.length) await pending.pop()!(); });
async function work() {
    const base = await mkdtemp(join(tmpdir(), 'studev-publish-'));
    pending.push(() => rm(base, { recursive: true, force: true }));
    const network = await startSite();
    pending.push(network.close);
    const frozenDirectory = join(base, 'frozen'), root = join(base, 'source');
    const legacy = await captureStableLegacy45(frozenDirectory, network.origin, { rate: Infinity, delayMs: 0 });
    const { files, snapshot } = v5Fixture('publish');
    const input = { ...files, [`${snapshot.search_base}/manifest.json`]: '{}', [`${snapshot.knowledge_base}/knowledge.json`]: '{}' };
    snapshot.all = Object.keys(input);
    for (const [path, value] of Object.entries(input)) {
        const spot = join(root, 'public', path);
        await mkdir(dirname(spot), { recursive: true });
        await writeFile(spot, value);
    }
    network.requests.length = 0;
    const deploy = vi.fn(async (site: string, project: { name: string; id: string }) => {
        expect(project).toEqual({ name: 'studev-data', id: 'makers-nmlv9rc4c2ob' });
        expect(JSON.parse(await readFile(join(site, '.edgeone/project.json'), 'utf8'))).toEqual({ Name: project.name, ProjectId: project.id });
        await expect(access(join(site, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(access(join(site, 'app-release.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        const { headers } = JSON.parse(await readFile(join(site, 'edgeone.json'), 'utf8'));
        expect(headers.find((rule: { source: string }) => rule.source === '/*').headers).toContainEqual({ key: 'Access-Control-Allow-Origin', value: '*' });
        expect(headers.find((rule: { source: string }) => rule.source === '/campus-release.json').headers)
            .toContainEqual({ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' });
        expect(headers.find((rule: { source: string }) => rule.source === snapshot.twin.pack.url).headers)
            .toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable, no-transform' });
        for (const [path, value] of Object.entries(network.fixture.roots)) expect(await readFile(join(site, path), 'utf8')).toBe(value);
        network.replaceWith(site);
        return 'mock-only';
    });
    const capturedSha256 = assetReceipt(await readFile(join(frozenDirectory, 'manifest.json'))).sha256;
    const options = { snapshot, root, frozenDirectory, tempBase: join(base, 'pending-build'),
        origin: network.origin, capturedSha256, deploy, fence: vi.fn(), visibleWithinMs: 0 };
    return { ...network, options, deploy, legacy };
}
it('combines the exact old snapshot with v5 and verifies all old files and two actual HTTP ranges after one mocked deploy', async () => {
    const { options, deploy, requests, legacy } = await work();
    const result = await publishFullV5(options);
    expect(result).toMatchObject({ deploymentId: 'mock-only', legacyFiles: legacy.files.length, v5Files: options.snapshot.all.length });
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(options.fence).toHaveBeenCalledOnce();
    const old = new Set(legacy.files.map(row => row.path));
    expect(requests.slice(0, 2).map(row => row.path)).toEqual(['/campus-release.json', '/campus-pointer.json']);
    const pre = requests.filter(row => !row.live);
    expect(pre.slice(-2).map(row => row.path)).toEqual(['/campus-release.json', '/campus-pointer.json']);
    expect(requests.filter(row => row.live && old.has(row.path)).map(row => row.path).sort()).toEqual([...old].sort());
    expect(await readdir(join(options.root, '.data'))).toEqual([]);
    expect(requests.filter(row => row.path === options.snapshot.twin.pack.url && row.range)).toHaveLength(2);
    expect(requests.some(row => row.path === '/app-release.json')).toBe(false);
    // Node may append another identity for a Range request.
    expect(requests.filter(row => !row.encoding || !row.encoding.split(',').every(value => value.trim() === 'identity')
        || !row.cache?.includes('no-cache'))).toEqual([]);
    expect(await readdir(dirname(deploy.mock.calls[0]![0]))).toEqual(['full-site', 'published.json']);
});

it.each(['locked checkout', 'missing frozen asset', 'old asset SHA mismatch', 'rewritten manifest', 'v5 source alias', 'old live pointer drift'] as const)(
    'stops before the deploy call for %s',
    async scenario => {
        const { options, deploy, change, fixture } = await work();
        if (scenario === 'locked checkout') await mkdir(join(options.root, '.data', 'campus-data-publish.lock'), { recursive: true });
        if (scenario === 'rewritten manifest') {
            const file = join(options.frozenDirectory, 'manifest.json');
            await writeFile(file, (await readFile(file, 'utf8')) + ' ');
        }
        const asset = fixture.release.all.at(-1)!;
        const body = join(options.frozenDirectory, 'site', asset);
        if (scenario === 'missing frozen asset') await rm(body);
        if (scenario === 'old asset SHA mismatch') await writeFile(body, Buffer.alloc(Buffer.byteLength(fixture.files[asset]!), 32));
        if (scenario === 'v5 source alias') {
            const mirror = join(options.root, 'public', options.snapshot.knowledge_base);
            const elsewhere = join(options.root, 'another');
            await mkdir(elsewhere, { recursive: true });
            for (const name of await readdir(mirror)) await writeFile(join(elsewhere, name), await readFile(join(mirror, name)));
            await rm(mirror, { recursive: true });
            await symlink(elsewhere, mirror, 'junction');
        }
        if (scenario === 'old live pointer drift') change(path => path === '/campus-pointer.json' ? { value: fixture.roots[path] + ' ' } : undefined);
        await expect(publishFullV5(options)).rejects.toThrow({
            'locked checkout': 'already locked',
            'missing frozen asset': 'partial or has unlisted files',
            'old asset SHA mismatch': 'bytes changed',
            'rewritten manifest': 'this run’s captured digest',
            'v5 source alias': 'invalid v5 resource file',
            'old live pointer drift': 'no longer matches',
        }[scenario]);
        expect(deploy).not.toHaveBeenCalled();
    });

it.each(['maker failure', 'old asset drift', 'bad pack status', 'compressed pack range'] as const)(
    'never retries deploy or records a verified publication after %s',
    async scenario => {
        const { options, deploy, change, fixture, requests } = await work();
        if (scenario === 'maker failure') deploy.mockRejectedValue(new Error('mock maker returned error'));
        if (scenario === 'old asset drift') change((path, _, live) => live && path === fixture.release.all[0] ? { value: 'corrupted old bytes' } : undefined);
        if (scenario === 'bad pack status') change((path, _, live) => live && path === options.snapshot.twin.pack.url ? { status: 200 } : undefined);
        if (scenario === 'compressed pack range') change((path, _, live) => live && path === options.snapshot.twin.pack.url ? { headers: { 'Content-Encoding': 'gzip' } } : undefined);
        await expect(publishFullV5(options)).rejects.toThrow('production publication could not be verified');
        expect(deploy).toHaveBeenCalledTimes(1);
        expect(await readdir(dirname(deploy.mock.calls[0]![0]))).toEqual(['full-site']);
        if (scenario === 'maker failure') expect(requests.every(row => !row.live)).toBe(true);
    });

it('waits for the new pointer before scanning the preserved tree once', async () => {
    const { options, deploy, change, requests, legacy } = await work();
    let stale = 2;
    change((path, _, live) => live && path === '/campus-pointer-v5.json' && stale-- > 0 ? { value: '{}' } : undefined);
    const result = await publishFullV5({ ...options, visibleWithinMs: 5_000 });
    expect(result.deploymentId).toBe('mock-only');
    expect(deploy).toHaveBeenCalledTimes(1);
    const live = requests.filter(row => row.live).map(row => row.path);
    const pointer = '/campus-pointer-v5.json';
    const preserved = legacy.files.map(row => row.path);
    expect(live.filter(path => path === pointer)).toHaveLength(3);
    expect(live.slice(0, live.lastIndexOf(pointer)).some(path => preserved.includes(path))).toBe(false);
    expect(live.filter(path => preserved.includes(path)).sort()).toEqual(preserved.sort());
}, 20_000);

it('refuses any unverified reuse when this run’s captured 4.5 locators are out of date', async () => {
    const { options, deploy, change, fixture } = await work();
    change(path => path === '/campus-release.json' ? { value: fixture.roots[path] + ' ' } : undefined);
    await expect(publishFullV5(options)).rejects.toThrow('no longer matches');
    expect(deploy).not.toHaveBeenCalled();
    expect(await readdir(join(options.root, '.data'))).toEqual([]);
});

it('keeps the existing hosted triggers in one serialized main-branch publication job', async () => {
    const workflow = await readFile('.github/workflows/data.yml', 'utf8');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toMatch(/repository_dispatch:\s*types: \[upstream-release\]/);
    expect(workflow).toMatch(/concurrency:\s*group: campus-data\s*cancel-in-progress: false/);
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    const ordered = ['name: Build the last legacy 4.5 update', 'run: npm run data:legacy',
        "name: Archive this run's 4.5 origin proof", 'name: Check data producer types', 'run: npm run data:publish'];
    const positions = ordered.map(fragment => workflow.indexOf(fragment));
    expect(positions.every((index, i) => index >= 0 && (i === 0 || index > positions[i - 1]!))).toBe(true);
    expect(workflow.indexOf('run: npm run digest', positions[2]!)).toBeGreaterThan(positions[2]!);
    expect(workflow).toContain('git worktree add --detach');
    expect(workflow).toContain('/site/campus-release.json');
    expect(workflow).toContain('if-no-files-found: error');
    expect(workflow).toContain('npx --no-install tsc --noEmit -p scripts/data/tsconfig.json');
    expect(workflow).toContain('run: npm run test:data');
    expect(workflow).toContain('run: npm run test:campus');
    expect(workflow).not.toMatch(/NEW_CONTRACT|gh workflow run deploy\.yml/);
});
