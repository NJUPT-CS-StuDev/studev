import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { FROZEN_45_FORMAT } from './frozen-45';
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
    // CI checks out a pinned manifest, not the historical payload. Build those
    // receipts independently; the capture code itself has a dedicated suite.
    const bodies: Record<string, string | Buffer> = { ...network.fixture.files, ...network.fixture.roots };
    const legacy = { format: FROZEN_45_FORMAT, origin: network.origin,
        files: Object.keys(bodies).sort().map(path => ({ path, ...assetReceipt(Buffer.from(bodies[path]!)) })) };
    await mkdir(frozenDirectory);
    await writeFile(join(frozenDirectory, 'manifest.json'), JSON.stringify(legacy) + '\n');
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
    const frozenManifestFile = join(frozenDirectory, 'manifest.json');
    const frozenManifestSha256 = assetReceipt(await readFile(frozenManifestFile)).sha256;
    const options = { snapshot, root, frozenManifestFile, tempBase: join(base, 'pending-build'),
        origin: network.origin, frozenManifestSha256, deploy };
    return { ...network, options, deploy, legacy };
}
it('combines the exact old snapshot with v5 and verifies all old files and two actual HTTP ranges after one mocked deploy', async () => {
    const { options, deploy, requests, legacy } = await work();
    const result = await publishFullV5(options);
    expect(result).toMatchObject({ deploymentId: 'mock-only', legacyFiles: legacy.files.length, v5Files: options.snapshot.all.length });
    expect(deploy).toHaveBeenCalledTimes(1);
    const old = new Set(legacy.files.map(row => row.path));
    expect(requests.slice(0, 2).map(row => row.path)).toEqual(['/campus-release.json', '/campus-pointer.json']);
    const pre = requests.filter(row => !row.live);
    expect(pre.slice(0, -2).map(row => row.path).sort()).toEqual([...old].sort());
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
            const file = options.frozenManifestFile;
            await writeFile(file, (await readFile(file, 'utf8')) + ' ');
        }
        const asset = fixture.release.all.at(-1)!;
        if (scenario === 'missing frozen asset') change(path => path === asset ? { status: 404 } : undefined);
        if (scenario === 'old asset SHA mismatch') change(path => path === asset ? { value: Buffer.alloc(Buffer.byteLength(fixture.files[asset]!), 32) } : undefined);
        if (scenario === 'v5 source alias') {
            const mirror = join(options.root, 'public', options.snapshot.knowledge_base);
            const elsewhere = join(options.root, 'another');
            await mkdir(elsewhere, { recursive: true });
            for (const name of await readdir(mirror)) await writeFile(join(elsewhere, name), await readFile(join(mirror, name)));
            await rm(mirror, { recursive: true });
            await symlink(elsewhere, mirror, 'junction');
        }
        if (scenario === 'old live pointer drift') change((path, reads) => path === '/campus-pointer.json' && reads > 1 ? { value: fixture.roots[path] + ' ' } : undefined);
        await expect(publishFullV5(options)).rejects.toThrow({
            'locked checkout': 'already locked',
            'missing frozen asset': 'identity HTTP 200',
            'old asset SHA mismatch': 'differs from the approved frozen receipt',
            'rewritten manifest': 'approved digest',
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

it('hits the frozen origin again on the next publish and cannot reuse the previous hydrated copy', async () => {
    const { options, deploy, change, fixture } = await work();
    await publishFullV5(options);
    expect(await readdir(join(options.root, '.data'))).toEqual([]);
    change(path => path === fixture.release.all[0] ? { value: 'changed after the first pass' } : undefined);
    await expect(publishFullV5(options)).rejects.toThrow('differs from the approved frozen receipt');
    expect(deploy).toHaveBeenCalledTimes(1);
});

it('keeps the existing hosted triggers in one serialized main-branch publication job', async () => {
    const workflow = await readFile('.github/workflows/data.yml', 'utf8');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toMatch(/repository_dispatch:\s*types: \[upstream-release\]/);
    expect(workflow).toMatch(/concurrency:\s*group: campus-data\s*cancel-in-progress: false/);
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain('run: npm run data:publish');
    expect(workflow).toContain('npx --no-install tsc --noEmit -p scripts/data/tsconfig.json');
    expect(workflow).toContain('run: npm run test:data');
    expect(workflow).toContain('run: npm run test:campus');
    expect(workflow).not.toMatch(/NEW_CONTRACT|gh workflow run deploy\.yml/);
});
