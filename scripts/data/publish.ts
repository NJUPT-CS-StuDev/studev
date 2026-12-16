import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import product from '../../product.json' with { type: 'json' };
import { CAMPUS_MAP_FILES, CAMPUS_MAP_ID, CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer,
    type CampusRelease } from '../../web/campus/world/release.ts';
import { prepareSite, directoryBytes, v5SiteHeaders } from './site.ts';
import { verifyPublishedTwin } from './twin.ts';
import { requireInstalledWayfindV5 } from './wayfind-v5.ts';
import { identityResponse, publishedV5Snapshot, v5Entry, v5Inventory, v5PublishMode } from './channel-v5.ts';

import { requireCurrentMain } from './production-context.ts';
const target = Object.freeze({ ...product.dataProject });
const temp = () => process.env.RUNNER_TEMP || (process.platform === 'win32' ? 'D:/Temp/studev-v5-data' : '/tmp/studev-v5-data');
const tree = async (base: string) => {
    await mkdir(base, { recursive: true });
    return mkdtemp(join(base, 'data-'));
};
const json = (file: string, input: unknown) => writeFile(file, JSON.stringify(input) + '\n', { flag: 'wx' });

export async function verifyV5Published(entry: string, publicRoot: string, snapshot: CampusRelease) {
    const origin = new URL(v5Entry(entry)).origin;
    const actual = await publishedV5Snapshot(origin);
    if (!isDeepStrictEqual(campusPointer(actual), campusPointer(snapshot))) {
        throw new Error(`expected v5 snapshot ${snapshot.version}, received ${actual.version}`);
    }
    const wanted = v5Inventory(snapshot).sort();
    if (!isDeepStrictEqual(v5Inventory(actual).sort(), wanted)
        || !isDeepStrictEqual([...actual.core!].sort(), [...snapshot.core!].sort()) || actual.bytes !== snapshot.bytes) {
        throw new Error('the v5 publication does not carry the complete staged inventory');
    }
    const expected = [
        `${snapshot.base}/calendar.json`,
        ...CAMPUS_MAP_FILES.map(name => `${snapshot.map_base}/${CAMPUS_MAP_ID}/${name}`),
        `${snapshot.search_base}/manifest.json`, `${snapshot.knowledge_base}/knowledge.json`,
    ];
    const embedded = `${snapshot.base}/entities/course-search/manifest.json`;
    if (wanted.includes(embedded)) expected.push(embedded);
    await Promise.all([
        verifyPublishedTwin(entry, publicRoot, snapshot.twin),
        ...expected.map(async path => {
            const [response, staged] = await Promise.all([
                identityResponse(origin, path),
                readFile(join(publicRoot, path)),
            ]);
            if (!Buffer.from(await response.arrayBuffer()).equals(staged)) throw new Error(`published v5 asset differs from staging: ${path}`);
        }),
    ]);
}

/** Repeat a read-only check until it holds or the bound passes; the last failure is the verdict. */
export async function converged(check: () => Promise<void>, boundMs = 10 * 60_000, pauseMs = Math.min(15_000, boundMs / 10)) {
    const deadline = Date.now() + boundMs;
    for (;;) {
        try { return await check(); }
        catch (error) {
            if (pauseMs <= 0 || Date.now() + pauseMs > deadline) throw error;
            console.log(`publication not yet visible (${(error as Error).message}); reading again in ${pauseMs / 1000}s`);
            await new Promise(resolve => setTimeout(resolve, pauseMs));
        }
    }
}

type Project = typeof target;
export type Deploy = (directory: string, project: Project) => Promise<string | undefined>;

// Provider errors may contain signed URLs and temporary upload credentials.
// Only report fixed diagnostic terms, even for malformed or non-JSON output.
export function deploymentResult(exit: number | null, output: string, errors: string) {
    let result;
    try { result = JSON.parse(output.trim().split(/\r?\n/).at(-1) || 'null'); } catch { /* npm or transport failure */ }
    if (exit !== 0 || result?.status !== 'success') {
        const diagnostic = (output + '\n' + errors).toLowerCase();
        const terms = ['npm error', 'project id', 'project name', 'region', 'get cos token', 'compress', 'upload', 'cos', 'deploy',
            'credentials', 'unauthorized', 'forbidden', 'authfailure', 'signature', 'quota', 'limit', 'exceed', 'storage', 'too large',
            'access denied', 'expired', 'invalid', 'not found', 'rate limit', 'timeout', 'timed out', 'connection', 'econnreset',
            'etimedout', 'enotfound', 'socket', 'certificate', 'network', 'internal error', 'unexpected token',
            '401', '403', '404', '408', '413', '429', '500', '502', '503', '504'].filter(term => diagnostic.includes(term));
        throw new Error(`Makers did not confirm success (${exit}, ${terms.join(', ') || 'unknown'}). Check the project before retrying`);
    }
    const id: unknown = result.deploymentId;
    return typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id) ? id : undefined;
}

/** Preserve the existing EdgeOne project and its pinned CLI; never replay deploy. */
export async function makersDeploy(directory: string, project: Project): ReturnType<Deploy> {
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error('run the production publisher with npm run data:publish');
    const args = [join(dirname(npm), 'npx-cli.js'), '--yes', 'edgeone@1.6.44', 'makers', 'deploy', directory, '-n', project.name, '--json'];
    const env: NodeJS.ProcessEnv = {};
    for (const name of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NPM_CONFIG_CACHE']) {
        if (process.env[name]) env[name] = process.env[name];
    }
    const token = process.env.EDGEONE_API_TOKEN || process.env.EDGEONE_PAGES_API_TOKEN;
    if (!token) throw new Error('the campus data workflow has no EdgeOne publishing credential');
    env.EDGEONE_PAGES_API_TOKEN = token;
    env.EDGEONE_PAGES_API_REGION = 'china';
    env.PAGES_SOURCE = 'skills';
    const child = spawn(process.execPath, args, { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout!.on('data', chunk => { output = (output + String(chunk)).slice(-16_000); });
    let errors = '';
    child.stderr!.on('data', chunk => { errors = (errors + String(chunk)).slice(-16_000); });
    const code = await new Promise<number | null>((done, fail) => { child.once('error', fail); child.once('close', done); });
    return deploymentResult(code, output, errors);
}

interface FullPublication {
    snapshot: CampusRelease; root: string; tempBase: string;
    origin: string; deploy: Deploy;
    fence: () => void;
    /** How long the edge may take to serve an accepted deployment. */
    visibleWithinMs?: number;
}

/** Injected only by offline/loopback tests; the CLI always uses the pinned
 * public manifest, existing data origin, and existing Makers project. */
export async function publishFullV5(options: FullPublication) {
    const { origin, snapshot } = options;
    v5Inventory(snapshot);
    const data = join(await realpath(options.root), '.data');
    await mkdir(data, { recursive: true });
    if (!(await lstat(data)).isDirectory()) throw new Error('the hydration directory must not be an alias');
    const lock = join(data, 'campus-data-publish.lock');
    try { await mkdir(lock); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        throw new Error('a campus data publication is already locked in this checkout', { cause: error });
    }
    try {
        const parent = await tree(options.tempBase);
        const site = join(parent, 'site');
        await prepareSite(site, snapshot, options.root);
        await mkdir(join(site, '.edgeone'));
        await json(join(site, '.edgeone', 'project.json'), { Name: target.name, ProjectId: target.id });
        await json(join(site, 'edgeone.json'), v5SiteHeaders(snapshot));
        await writeFile(join(site, 'index.html'), '<!doctype html><meta charset="utf-8"><title>StuDev data</title>', { flag: 'wx' });
        options.fence();
        const entry = new URL(CAMPUS_RELEASE_V5_PATH, origin).href;
        let deploymentId: string | undefined;
        try {
            deploymentId = await options.deploy(site, target);
            await converged(() => verifyV5Published(entry, site, snapshot), options.visibleWithinMs);
        } catch (error) {
            throw new Error(`production publication could not be verified; check the existing project before any further action: ${(error as Error).message}`, { cause: error });
        }
        const receipt = { entry, deploymentId, version: snapshot.version, files: snapshot.all!.length };
        await json(join(parent, 'published.json'), receipt); // Never part of the uploaded tree.
        return receipt;
    } finally {
        await rmdir(lock);
    }
}

async function main() {
    const mode = v5PublishMode(process.argv.slice(2));
    const root = process.cwd();
    const destination = process.env.STUDEV_V5_CAMPUS_ENTRY;
    if (mode === 'verify' && !destination) throw new Error('set STUDEV_V5_CAMPUS_ENTRY to the approved v5 verification URL');
    const snapshot = await (await import('../../web/pwa/release.ts')).offlineRelease();
    v5Inventory(snapshot);
    const wasm = await requireInstalledWayfindV5();
    if (mode === 'prepare') {
        const output = await tree(temp()), contents = join(output, 'site');
        await prepareSite(contents, snapshot, root);
        await json(join(output, 'v5-headers.json'), v5SiteHeaders(snapshot));
        await json(join(output, 'v5-staging.json'), {
            entries: [CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH], version: snapshot.version,
            bytes: await directoryBytes(contents), wayfindWasmSha256: wasm,
        });
        console.log(`prepared campus data at ${contents}`);
    } else if (mode === 'verify') {
        await verifyV5Published(destination!, join(root, 'public'), snapshot);
        console.log(`v5 entries, map assets and pack ranges verified at ${destination}`);
    } else {
        console.log(await publishFullV5({
            snapshot, root, tempBase: temp(),
            origin: product.campusOrigin, deploy: makersDeploy, fence: requireCurrentMain,
        }));
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
