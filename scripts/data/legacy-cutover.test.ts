import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer } from '../../src/campus/world/release.ts';
import { legacyRefreshRequired, publishedV5Snapshot } from './cutover-state.ts';
import { captureStableLegacy45, verifyFrozen45 } from './frozen-45.ts';
import { publishLegacyRefresh } from './legacy-cutover.ts';
import { checkProductionWorkflow } from './production-context.ts';
import { publishFullV5 } from './publish.ts';
import { legacyFixture, startSite } from './test-frozen-45.ts';
import { v5Fixture } from './test-v5-fixture.ts';
import { assetReceipt } from './twin.ts';

const pending: (() => Promise<void>)[] = [];
afterEach(async () => { while (pending.length) await pending.pop()!(); });
async function writeTree(root: string, files: Record<string, string | Buffer>) {
    for (const [path, value] of Object.entries(files)) {
        const file = join(root, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, value);
    }
}
async function setup() {
    const dir = await mkdtemp(join(tmpdir(), 'studev-legacy-cutover-'));
    pending.push(() => rm(dir, { recursive: true, force: true }));
    const edge = await startSite();
    pending.push(edge.close);
    return { dir, edge, stage: join(dir, 'current-4.5-production-build'), frozenDirectory: join(dir, 'captured') };
}
async function newLegacy(stage: string, resources = 0) {
    const last = legacyFixture('r4-new-daily');
    for (let i = 0; i < resources; i++) {
        const f = last.release.texts_base + '/part-' + i + '.json';
        const body = JSON.stringify({ file: i, body: 'not sensitive'.repeat(440) });
        last.files[f] = body; last.release.all.push(f); last.release.bytes += Buffer.byteLength(body);
    }
    last.roots['/campus-release.json'] = JSON.stringify(last.release, null, 2) + '\r\n';
    await writeTree(stage, { ...last.files, ...last.roots, '/.edgeone/project.json': '{}', '/edgeone.json': '{}', '/index.html': '<!doctype html>' });
    return last;
}

it('publishes the same-run 4.5 first, redoes both unstable reads, then preserves it in an offline v5 deployment', async () => {
    const { dir, edge, stage, frozenDirectory } = await setup();
    const { files, release } = await newLegacy(stage, 30);
    expect(legacyRefreshRequired(await publishedV5Snapshot(edge.origin), 'map-v1.0.0')).toBe(true);
    const fence = vi.fn();
    const update45 = vi.fn(async (target: string) => {
        expect(target).toBe(stage);
        edge.replaceWith(target);
        return 'first-mock-deployment';
    });
    const required = await publishLegacyRefresh({ origin: edge.origin, stage, deploy: update45, fence });
    expect(update45).toHaveBeenCalledOnce();
    expect(required.files.find(f => f.path === '/campus-release.json')!.sha256)
        .toBe(assetReceipt(await readFile(join(stage, 'campus-release.json'))).sha256);

    const drifting = release.all.at(-1)!;
    edge.change((path, reads) => path === drifting && reads === 2 ? { value: Buffer.alloc(Buffer.byteLength(files[path]!), 88) } : undefined);
    const retry = vi.fn();
    const fresh = await captureStableLegacy45(frozenDirectory, edge.origin, { required, rate: Infinity, delayMs: 0, onRetry: retry });
    expect(retry).toHaveBeenCalledExactlyOnceWith(1);
    for (const path of release.all) expect(edge.requests.filter(row => row.path === path)).toHaveLength(4);
    expect((await verifyFrozen45(frozenDirectory, edge.origin)).manifest).toEqual(fresh);
    expect(fresh.files).toHaveLength(release.all.length + 2);

    const { snapshot, files: v5Files } = v5Fixture('cutover');
    const assets = { ...v5Files, [snapshot.search_base + '/manifest.json']: '{}', [snapshot.knowledge_base + '/knowledge.json']: '{}' };
    snapshot.all = Object.keys(assets);
    const root = join(dir, 'active-source');
    await writeTree(join(root, 'public'), assets);
    const deploy = vi.fn(async (target: string) => {
        expect(update45).toHaveBeenCalledOnce();
        expect(retry).toHaveBeenCalledOnce();
        expect(await readdir(target)).not.toContain('manifest.json');
        edge.replaceWith(target);
        return 'second-mock-deployment';
    });
    const capturedSha256 = assetReceipt(await readFile(join(frozenDirectory, 'manifest.json'))).sha256;
    const result = await publishFullV5({ snapshot, root, frozenDirectory, capturedSha256, tempBase: dir, origin: edge.origin, deploy, fence });
    expect(result).toMatchObject({ version: snapshot.version, legacyFiles: fresh.files.length, deploymentId: 'second-mock-deployment' });
    expect(deploy).toHaveBeenCalledOnce();
    expect(fence).toHaveBeenCalledTimes(2);
    expect(edge.requests.filter(row => row.path === snapshot.twin.pack.url && row.range)).toHaveLength(2);
    expect((await publishedV5Snapshot(edge.origin))?.version).toBe(snapshot.version);
    expect(legacyRefreshRequired(await publishedV5Snapshot(edge.origin), snapshot.map_version)).toBe(false);
});

it('rejects two unchanged stale responses until the emitted 4.5 locators become visible', async () => {
    const { edge, stage } = await setup();
    await newLegacy(stage);
    const deploy = vi.fn(async () => 'not-visible');
    await expect(publishLegacyRefresh({ origin: edge.origin, stage, deploy, fence: vi.fn(), timeoutMs: 250, intervalMs: 10 }))
        .rejects.toThrow('exact locators were not visible');
    expect(deploy).toHaveBeenCalledOnce();
    expect(edge.requests.filter(row => row.path === '/campus-release.json').length).toBeGreaterThanOrEqual(2);
    expect(edge.requests.some(row => row.path.startsWith('/data/'))).toBe(false);
});

it('blocks the legacy replacement for either a complete or a half-live v5 publication', async () => {
    const { edge, stage } = await setup();
    await newLegacy(stage);
    const { snapshot } = v5Fixture('already-live');
    const deploy = vi.fn(async () => 'unexpected');
    edge.change(path => path === CAMPUS_RELEASE_V5_PATH ? { value: JSON.stringify(snapshot) } : undefined);
    await expect(publishLegacyRefresh({ origin: edge.origin, stage, deploy, fence: vi.fn() })).rejects.toThrow('only one published v5 locator');
    edge.change(path => path === CAMPUS_RELEASE_V5_PATH ? { value: JSON.stringify(snapshot) }
        : path === CAMPUS_POINTER_V5_PATH ? { value: JSON.stringify(campusPointer(snapshot)) } : undefined);
    await expect(publishLegacyRefresh({ origin: edge.origin, stage, deploy, fence: vi.fn() })).rejects.toThrow('refusing a 4.5-only upload');
    expect(deploy).not.toHaveBeenCalled();
});

it('only allows production publication from the main data workflow', () => {
    const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'NJUPT-CS-StuDev/studev', GITHUB_REF: 'refs/heads/main',
        GITHUB_WORKFLOW_REF: 'NJUPT-CS-StuDev/studev/.github/workflows/data.yml@refs/heads/main',
        GITHUB_SHA: '0'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', RUNNER_TEMP: tmpdir() };
    expect(checkProductionWorkflow(env)).toMatchObject({ run: '123', attempt: '2' });
    for (const change of [{}, { GITHUB_REF: 'refs/heads/twin-map' }, { GITHUB_WORKFLOW_REF: 'other' }, { GITHUB_RUN_ID: '../x' }]) {
        if (!Object.keys(change).length) expect(() => checkProductionWorkflow(change)).toThrow('serialized data.yml');
        else expect(() => checkProductionWorkflow({ ...env, ...change })).toThrow('serialized data.yml');
    }
    expect(() => legacyRefreshRequired(undefined, 'map-v0.9.2')).toThrow('waits for the published map-v1.0.0');
});
