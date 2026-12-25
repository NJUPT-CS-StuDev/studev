import { Makers, ValidationError } from '@edgeone/makers-sdk';
import { deployDirectory, publicationError, publishArtifact, readMakers, submitSealedArchive } from '../release/makers.ts';
import { lstat, mkdir, mkdtemp, readFile, realpath, rmdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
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

export function officialTransport(value: string | undefined): 'sdk' | 'cli' {
    if (value == null || value === '' || value === 'sdk') return 'sdk';
    if (value === 'cli') return 'cli';
    throw new ValidationError('unknown campus publication transport');
}

async function makersDeploy(directory: string, project: Project): ReturnType<Deploy> {
    const token = process.env.EDGEONE_API_TOKEN;
    if (!token) throw new Error('the campus data workflow has no EdgeOne publishing credential');
    const makers = new Makers({ token, region: 'china', timeout: 180 });
    try {
        const actual = await readMakers(() => makers.projects.get({ projectId: project.id }));
        if (actual.projectId !== project.id || actual.name !== project.name || actual.provider !== 'Upload')
            throw new ValidationError('unexpected deployment target');
    } catch (error) {
        throw publicationError(error, 'look up project');
    }
    // Seal the exact approved tree before the vendor writes its own project metadata.
    // Keep a checksum for auditable CI diagnostics; production writes run only in this workflow.
    const sealed = join(process.env.RUNNER_TEMP!, `studev-campus-sealed-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
    const seal = spawnSync('python3', [fileURLToPath(new URL('./seal-public-site.py', import.meta.url)), directory, sealed], {
        env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 300_000, maxBuffer: 4096,
    });
    if (seal.status !== 0 || !/^Sealed public site: [1-9]\d* files; archive SHA256 [a-f0-9]{64}$/.test(seal.stdout?.trim() || ''))
        throw new Error('Could not verify the public input archive. No upload was attempted.');
    console.log(seal.stdout.trim());
    const archive = join(sealed, 'campus-site.zip');
    requireCurrentMain();
    const transport = officialTransport(process.env.STUDEV_DATA_TRANSPORT);
    console.log('Fixed-project cloud publication transport:', transport);
    return deployDirectory(makers.deployments, transport === 'sdk'
        ? () => submitSealedArchive(makers.deployments, archive, project.id)
        : async () => (await publishArtifact({ archive }, dirname(directory), project, token)).deploymentId, project.id, requireCurrentMain);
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
