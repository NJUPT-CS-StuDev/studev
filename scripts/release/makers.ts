import { type Deployments, type Deployment, AuthError, ConflictError, MakersError, NotFoundError, RateLimitError, TimeoutError, UploadError, ValidationError } from '@edgeone/makers-sdk';
import { setTimeout as pause } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

type Stage = 'look up project' | 'upload' | 'create deployment' | 'wait for deployment';
const transportErrors = ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNABORTED', 'EPIPE', 'ECONNREFUSED', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'];
const diagnostics = new Set([...transportErrors, 'StorageLimit', 'FileLimit', 'Archive', 'COS', 'CLI', 'NoReceipt', 'DeploymentFailed',
    'EndpointCheck', 'TargetProject', 'NoProcess', 'APIRequest', 'LocalArtifact', 'Transport', 'AccessDenied', 'AuthFailure', 'InvalidParameter', 'InternalError', 'ResourceUnavailable',
    'UnauthorizedOperation', 'RequestLimitExceeded', 'FailedOperation']);

function transient(error: unknown) {
    if (!(error instanceof MakersError) || error instanceof AuthError || error instanceof ValidationError) return false;
    if (['StorageLimit', 'FileLimit', 'DeploymentFailed'].includes(error.code ?? '')) return false;
    return error.httpStatus == null
        ? error instanceof TimeoutError || transportErrors.includes(error.code ?? '')
        : [408, 502, 503, 504, 522, 524].includes(error.httpStatus);
}

// A failed history read does not authorize another upload. Repeat only the read.
export async function readMakers<T>(read: () => Promise<T>, delay: (ms: number) => Promise<void> = pause) {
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
            : transportErrors.find(key => reason.includes(key))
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
    return { deploymentId: result.deploymentId as string, url: typeof result.url === 'string' ? result.url : undefined };
}

type Artifact = { archive: string } | { directory: string; config: string };

export async function publishArtifact(artifact: Artifact, parent: string, project: { name: string; id: string },
    token: string, environment: 'production' | 'preview' = 'production') {
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error('run the production publisher with npm');
    const work = await mkdtemp(join(parent, 'makers-upload-'));
    // A verified existing link forces the CLI to resolve this ID first and stop non-interactively if it is missing.
    // Never let its name-only auto-create path choose a target in production.
    const linked = join(work, '.edgeone');
    await mkdir(linked);
    await writeFile(join(linked, 'project.json'), JSON.stringify({ Name: project.name, ProjectId: project.id }) + '\n', { flag: 'wx' });
    // Makers recognizes full-stack output by its generated .edgeone layout.
    // The directory uploader packages that layout together with edgeone.json.
    const input = 'archive' in artifact ? resolve(artifact.archive) : resolve(artifact.directory);
    if ('directory' in artifact) await copyFile(artifact.config, join(work, 'edgeone.json'));
    const args = [join(dirname(npm), 'npx-cli.js'), '--offline', '--yes', 'edgeone@1.7.11', 'makers', 'deploy', input,
        '-n', project.name, '-e', environment, '--skip-ai-gateway-sync', '--json'];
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
