import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import product from '../../product.json' with { type: 'json' };
import { captureStableLegacy45, inspectStagedLegacy45, verifyLiveLegacyEntries, type LegacyAnchors } from './frozen-45.ts';
import { FIRST_V5_MAP, publishedV5Snapshot } from './cutover-state.ts';
import { checkProductionWorkflow, publicationDirectory, requireCurrentMain } from './production-context.ts';
import { makersDeploy, type Deploy } from './publish.ts';

// v4.5.0 production source, not the trigger SHA and not a moving ref. Keep the
// old original compiler/packaging implementation out of the active app.
const LAST_V4_PUBLISHER = '6ee28c74f4b029142fbbe23bd5d45717e856947b';

interface RefreshOptions {
    origin: string;
    stage: string;
    deploy: Deploy;
    fence: () => void;
    timeoutMs?: number;
    intervalMs?: number;
    signal?: AbortSignal;
}
export async function publishLegacyRefresh(options: RefreshOptions): Promise<LegacyAnchors> {
    const { origin, stage, deploy, fence, timeoutMs = 180_000, intervalMs = 3000, signal } = options;
    const expected = await inspectStagedLegacy45(stage, origin);
    signal?.throwIfAborted();
    fence();
    // Recheck after compiling and staging the legacy release, immediately
    // before the full-tree upload could replace a newly live v5.
    if (await publishedV5Snapshot(origin)) throw new Error('v5 became public; refusing a 4.5-only upload');
    signal?.throwIfAborted();
    await deploy(stage, product.dataProject);
    // Never call deploy twice. Wait for exact bytes of our own today's release,
    // not two CDN responses which happen to match an earlier upload.
    const deadline = AbortSignal.timeout(timeoutMs);
    const timer = signal ? AbortSignal.any([deadline, signal]) : deadline;
    try {
        while (!timer.aborted) {
            try { await verifyLiveLegacyEntries(expected, timer); return expected; }
            catch { await sleep(intervalMs, undefined, { signal: timer }); }
        }
    } catch (error) {
        if (!timer.aborted) throw error;
    }
    signal?.throwIfAborted();
    throw new Error('4.5 upload was attempted but its exact locators were not visible before the deadline; inspect live state');
}

async function prepareLegacyRoot(root: string, stage: string) {
    root = resolve(root);
    if (!(await lstat(root)).isDirectory() || await realpath(root) !== root) throw new Error('invalid legacy publisher checkout');
    const rev = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (rev.status !== 0 || rev.stdout.trim() !== LAST_V4_PUBLISHER) throw new Error('legacy publisher checkout is not the released 4.5 revision');
    // Invoke the original staging implementation in its own pinned checkout.
    // The helper needs neither cloud publisher nor private upstream credentials.
    const env = { ...process.env };
    delete env.EDGEONE_API_TOKEN; delete env.EDGEONE_PAGES_API_TOKEN; delete env.DATA_TOKEN; delete env.GH_TOKEN;
    const cmd = "import { prepareSite } from './scripts/data/site.ts'; await prepareSite(process.argv[1]);";
    const staged = spawnSync(process.execPath, ['--input-type=module', '-e', cmd, stage], { cwd: root, env, stdio: ['ignore', 'ignore', 'ignore'] });
    if (staged.status !== 0) throw new Error('the released 4.5 site preparation failed');
}

async function main() {
    const run = checkProductionWorkflow();
    const destination = await publicationDirectory();
    if (process.argv.length !== 2 || !process.env.GITHUB_ENV || !process.env.GITHUB_STEP_SUMMARY
        || !['true', 'false'].includes(process.env.STUDEV_REFRESH_LEGACY || '')) throw new Error('run data:legacy in data.yml');
    const refresh = process.env.STUDEV_REFRESH_LEGACY === 'true';
    if (refresh && process.env.MAP_VERSION !== FIRST_V5_MAP) throw new Error('first 4.5 refresh is only for the map v1.0.0 cutover');
    const origin = product.campusOrigin;
    let anchors: LegacyAnchors | undefined;
    const abort = new AbortController();
    const cancel = () => abort.abort(new Error('campus capture cancelled'));
    process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
    try {
        if (refresh) {
            const stage = await mkdtemp(join(run.temp, 'legacy-4.5-stage-'));
            try {
                await prepareLegacyRoot(join(run.temp, 'legacy-publisher-' + run.run + '-' + run.attempt), stage);
                anchors = await publishLegacyRefresh({ origin, stage, deploy: makersDeploy, fence: requireCurrentMain, signal: abort.signal });
            } finally { await rm(stage, { recursive: true, force: true }); }
        } else if (!await publishedV5Snapshot(origin)) {
            throw new Error('v5 disappeared while queued; no 4.5 refresh was authorized by the input plan');
        }
        const captured = await captureStableLegacy45(destination, origin, { required: anchors, signal: abort.signal,
            onRetry: attempt => console.log('4.5 changed while reading, restarting both full reads after attempt ' + attempt) });
        abort.signal.throwIfAborted();
        const body = await readFile(join(destination, 'manifest.json'));
        const sha = createHash('sha256').update(body).digest('hex');
        const release = JSON.parse(await readFile(join(destination, 'site', 'campus-release.json'), 'utf8')) as { version: string };
        if (!/^[A-Za-z0-9._-]+$/.test(release.version)) throw new Error('unexpected captured 4.5 release name');
        await appendFile(process.env.GITHUB_ENV, 'STUDEV_LEGACY_45_SHA256=' + sha + '\n');
        const summary = 'Captured legacy 4.5 ' + release.version + ': ' + captured.files.length + ' files, SHA-256 ' + sha;
        await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
        console.log(summary);
    } finally {
        process.off('SIGINT', cancel); process.off('SIGTERM', cancel);
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
