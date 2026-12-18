import { type Deployments, type Deployment, AuthError, ConflictError, Makers, MakersError, NotFoundError, RateLimitError, TimeoutError, UploadError, ValidationError } from '@edgeone/makers-sdk';
import { setTimeout as pause } from 'node:timers/promises';
import { lstat, mkdir, mkdtemp, readFile, realpath, rmdir, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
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

type Stage = 'look up project' | 'upload' | 'create deployment' | 'wait for deployment';
const transport = ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNABORTED', 'EPIPE', 'ECONNREFUSED', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'];
const diagnostics = new Set([...transport, 'StorageLimit', 'FileLimit', 'Archive', 'COS', 'CLI', 'NoReceipt', 'DeploymentFailed',
    'EndpointCheck', 'TargetProject', 'NoProcess', 'APIRequest', 'LocalArtifact', 'Transport', 'AccessDenied', 'AuthFailure', 'InvalidParameter', 'InternalError', 'ResourceUnavailable',
    'UnauthorizedOperation', 'RequestLimitExceeded', 'FailedOperation']);

function transient(error: unknown) {
    if (!(error instanceof MakersError) || error instanceof AuthError || error instanceof ValidationError) return false;
    if (['StorageLimit', 'FileLimit', 'DeploymentFailed'].includes(error.code ?? '')) return false;
    return error.httpStatus == null
        ? error instanceof TimeoutError || transport.includes(error.code ?? '')
        : [408, 502, 503, 504, 522, 524].includes(error.httpStatus);
}

// A failed history read does not authorize another upload. Repeat only the read.
async function readMakers<T>(read: () => Promise<T>, delay: (ms: number) => Promise<void> = pause) {
    for (let attempt = 1; ; attempt++) {
        try { return await read(); }
        catch (error) {
            if (attempt >= 4 || !transient(error)) throw error;
            await delay(15_000 * attempt);
        }
    }
}

/** Signed COS links, headers and provider messages must not reach a public build log. */
export function publicationError(error: unknown, stage: Stage) {
    const facts: string[] = [stage];
    const known = [AuthError, ValidationError, UploadError, RateLimitError, TimeoutError, NotFoundError, ConflictError];
    const category = known.find(type => error instanceof type);
    if (category) facts.push(category.name);
    if (error instanceof MakersError) {
        const status = error.httpStatus;
        if (status && Number.isInteger(status) && status >= 400 && status < 600) facts.push(`HTTP ${status}`);
        if (error.code && diagnostics.has(error.code)) facts.push(error.code);
    }
    return new Error(`Makers did not confirm success (${facts.join(', ')}). Check the project before retrying`);
}

/** The upload CLI streams large campus snapshots to COS. Its output can include
 * signed links. Only a checked receipt or a fixed failure category may escape. */
const uploaderStages: ReadonlyArray<readonly [string, RegExp]> = [
    ['wait', /waiting for deployment to complete|Created deployment with Deployment ID/i],
    ['create', /Creating deployment in /i],
    ['transfer', /Uploading (zip file|folder) to EdgeOne COS|uploadToEdgeOneCOS|uploadFilesBatch/i],
    ['project', /Using Project ID:/i],
    ['endpoint', /Validating API endpoint/i],
    ['entry-path', /deploying .+ to project /i],
    ['preflight-project', /using existing project/i],
    ['start', /Pages Deploy/i],
];

/** Keep only a fixed stage, never a provider URL/message, from earlier CLI output.
 * JSON mode and a long transfer may leave no stage strings in the final 16 KiB. */
export function uploaderProgress() {
    let stage = uploaderStages.length;
    const carry = { stdout: '', stderr: '' };
    return {
        observe(stream: keyof typeof carry, raw: string) {
            const text = (carry[stream] + raw).replace(/\x1b\[[0-9;]*m/g, '');
            carry[stream] = text.slice(-128);
            for (let i = 0; i < stage; i++) if (uploaderStages[i]![1].test(text)) { stage = i; break; }
        },
        label() { return uploaderStages[stage]?.[0] ?? 'no-recognised-marker'; },
    };
}

export function readReceipt(projectId: string, exit: number | null, output: string, errors: string) {
    let result;
    try { result = JSON.parse(output.trim().split(/\r?\n/).at(-1) || 'null'); } catch { /* npm or transport failure */ }
    if (result?.status === 'success' && (result.projectId !== projectId || typeof result.deploymentId !== 'string'
        || !/^[A-Za-z0-9_-]+$/.test(result.deploymentId))) throw new ValidationError('invalid receipt');
    if (exit !== 0 || result?.status !== 'success') {
        // Never log a CLI message or URL. A failed compression attempt may have been
        // followed by a successful upload, so prefer the final structured error.
        const reason = typeof result?.error === 'string' ? result.error : output + '\n' + errors;
        const status = reason.match(/\b(?:http(?: status)?|status(?: code)?|code|error)[: =]+([45]\d\d)\b/i);
        const officialStatus = reason.match(/API request failed \(([45]\d\d)\)/i);
        const httpStatus = status ? Number(status[1]) : officialStatus ? Number(officialStatus[1]) : null;
        const code = /storage limit|storage quota/i.test(reason) ? 'StorageLimit'
            : /file (count|size) (limit|exceeds)|too many files|too_much_files/i.test(reason) ? 'FileLimit'
            : /deployment failed with status/i.test(reason) ? 'DeploymentFailed'
            : transport.find(key => reason.includes(key))
            ?? (/timeout of \d+ms exceeded|socket hang up|connection timed out/i.test(reason) ? 'ETIMEDOUT'
                : /invalid EDGEONE_PAGES_API_TOKEN|(?:unable|failed|error) (?:to |while )?validat(?:e|ing).{0,16}endpoint/i.test(reason) ? 'EndpointCheck'
                : /project id after get.create|this project type does not support|project name is required/i.test(reason) ? 'TargetProject'
                : /unauthori[sz]ed|invalid credential|access denied|signature.*(invalid|expired)/i.test(reason) ? 'AccessDenied'
                : /error uploading to COS|COS upload failed|COS temp token|COS parameters/i.test(reason) ? 'COS'
                : /compressing folder|zipFile/i.test(reason) ? 'Archive'
                : /fetch failed|network error|failed to fetch|network connectivity/i.test(reason) ? 'Transport'
                : /Cannot find module|npm error|npm ERR!|could not determine executable|command not found|ERESOLVE|ENOTCACHED/i.test(reason) ? 'CLI'
                : /ENOENT|ENOSPC|EACCES|EISDIR|deploy path not found/i.test(reason) ? 'LocalArtifact'
                : /failed to create deployment|API request failed/i.test(reason) ? 'APIRequest'
                : exit == null ? 'NoProcess' : 'NoReceipt');
        throw new UploadError(httpStatus === 522 ? 'gateway timeout' : 'unconfirmed deployment', { code, httpStatus });
    }
    return result.deploymentId as string;
}

async function publishArchive(archive: string, work: string, project: Project, token: string) {
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error('run the production publisher with npm run data:publish');
    // A verified existing link forces the CLI to resolve this ID first and stop non-interactively if it is missing.
    // Never let its name-only auto-create path choose a target in production.
    const linked = join(work, '.edgeone');
    await mkdir(linked);
    await json(join(linked, 'project.json'), { Name: project.name, ProjectId: project.id });
    const args = [join(dirname(npm), 'npx-cli.js'), '--offline', '--yes', 'edgeone@1.7.11', 'makers', 'deploy', archive, '-n', project.name, '-e', 'production', '--skip-ai-gateway-sync', '--json'];
    const env: NodeJS.ProcessEnv = {};
    for (const name of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'NPM_CONFIG_CACHE']) {
        if (process.env[name]) env[name] = process.env[name];
    }
    env.EDGEONE_PAGES_API_TOKEN = token;
    env.EDGEONE_PAGES_API_REGION = 'china';
    env.PAGES_SOURCE = 'skills';
    env.CI = 'true';
    const child = spawn(process.execPath, args, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const progress = uploaderProgress();
    let output = '';
    child.stdout!.on('data', chunk => { const text = String(chunk); progress.observe('stdout', text); output = (output + text).slice(-16_000); });
    let errors = '';
    child.stderr!.on('data', chunk => { const text = String(chunk); progress.observe('stderr', text); errors = (errors + text).slice(-16_000); });
    const code = await new Promise<number | null>((done, fail) => { child.once('error', fail); child.once('close', done); });
    try { return readReceipt(project.id, code, output, errors); }
    catch (error) {
        // Never print the tool's raw output. Only these fixed markers can leave this process.
        let envelope: 'error' | 'success' | 'other' | 'absent' = 'absent';
        try {
            const json = JSON.parse(output.trim().split(/\r?\n/).at(-1) || 'null');
            if (json && typeof json === 'object') envelope = json.status === 'error' ? 'error' : json.status === 'success' ? 'success' : 'other';
        } catch { /* only the fixed label is logged */ }
        console.log(`Makers CLI checkpoint: phase=${progress.label()}, envelope=${envelope}, exit=${Number.isInteger(code) ? code : 'signal'}, stdout=${output.length ? 'present' : 'empty'}, stderr=${errors.length ? 'present' : 'empty'}`);
        throw error;
    }
}

/** Without a receipt, resolve at most one new production deployment. Only a
 * transient transport failure and unchanged history permit resubmission. Every successful
 * deployment must still pass the public snapshot check in publishFullV5. */
export async function deployDirectory(
    deployments: Pick<Deployments, 'listAll' | 'wait'>, submit: () => Promise<string>, projectId: string,
    fence: () => void, delay: (ms: number) => Promise<void> = pause,
) {
    const inventory = async () => {
        const records = new Map<string, Deployment>();
        for await (const row of deployments.listAll({ projectId })) {
            if (row.projectId !== projectId || !row.deploymentId || !row.status || !row.env)
                throw new ValidationError('invalid deployment inventory');
            if (row.env === 'Production') records.set(row.deploymentId, row);
        }
        return records;
    };
    let stage: Stage = 'look up project';
    try {
        const before = await readMakers(inventory, delay);
        if ([...before.values()].some(row => row.status === 'Pending' || row.status === 'Process'))
            throw new ConflictError('production deployment in progress');
        let receipt: string | undefined;
        for (let attempt = 1; !receipt; attempt++) {
            stage = 'create deployment';
            try {
                receipt = await submit();
                if (!receipt) throw new ValidationError('missing receipt');
            } catch (error) {
                const retry = transient(error);
                if (!retry && !(error instanceof UploadError)) throw error;
                console.log('No confirmed receipt. Checking the production deployment history.');
                for (const ms of [15_000, attempt * 60_000 - 15_000]) {
                    await delay(ms);
                    const after = await readMakers(inventory, delay);
                    for (const [id, row] of before) {
                        if (after.get(id)?.status !== row.status) throw new ConflictError('production history changed');
                    }
                    const added = [...after.values()].filter(row => !before.has(row.deploymentId));
                    if (added.length > 1) throw new ConflictError('ambiguous deployment receipt');
                    if (added.length) { receipt = added[0]!.deploymentId; break; }
                    if ([...before].some(([id, row]) => after.get(id)?.usedInProd !== row.usedInProd))
                        throw new ConflictError('production target changed');
                }
                if (receipt) break;
                if (!retry || attempt >= 4) throw error;
                console.log(publicationError(error, stage).message, 'History unchanged. Rechecking main before retry.');
                fence();
            }
        }
        stage = 'wait for deployment';
        if (before.has(receipt) || !/^[A-Za-z0-9_-]+$/.test(receipt))
            throw new ValidationError('invalid deployment receipt');
        const result = await readMakers(() => deployments.wait({ projectId, deploymentId: receipt }), delay);
        if (result.projectId !== projectId || result.deploymentId !== receipt ||
            result.env !== 'Production' || result.status !== 'Success' || (result.code != null && result.code !== 0))
            throw new ValidationError('unsuccessful deployment');
        return result.deploymentId;
    } catch (error) {
        throw publicationError(error, stage);
    }
}

export function officialTransport(value: string | undefined): 'sdk' | 'cli' {
    if (value == null || value === '' || value === 'sdk') return 'sdk';
    if (value === 'cli') return 'cli';
    throw new ValidationError('unknown campus publication transport');
}

/** Direct, fixed-project submission with the official SDK. It never discovers or
 * creates projects by name. The outer coordinator still owns reconciliation and waiting. */
export async function submitSealedArchive(deployments: Pick<Deployments, 'deploy'>, archive: string, projectId: string) {
    let uploaded = false;
    try {
        const result = await deployments.deploy({projectId, env: 'Production', artifact: { archive }, wait: false,
            onUploadProgress: () => { uploaded = true; console.log('Makers SDK confirmed COS upload.'); }});
        if (!result || result.projectId !== projectId || result.env !== 'Production' || typeof result.deploymentId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(result.deploymentId))
            throw new ValidationError('unexpected fixed-project deployment receipt');
        return result.deploymentId;
    } catch (error) {
        // Never print the underlying SDK message, signed URL, or credential material.
        console.log('Makers SDK checkpoint:', uploaded ? 'await-create-receipt' : 'before-confirmed-upload');
        throw error;
    }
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
    const work = await mkdtemp(join(dirname(directory), 'uploader-'));
    requireCurrentMain();
    const transport = officialTransport(process.env.STUDEV_DATA_TRANSPORT);
    console.log('Fixed-project cloud publication transport:', transport);
    return deployDirectory(makers.deployments, transport === 'sdk'
        ? () => submitSealedArchive(makers.deployments, archive, project.id)
        : () => publishArchive(archive, work, project, token), project.id, requireCurrentMain);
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
