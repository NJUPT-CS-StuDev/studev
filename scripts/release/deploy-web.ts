import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { Makers, ValidationError } from '@edgeone/makers-sdk';
import product from '../../product.json' with { type: 'json' };
import { deployDirectory, publicationError, publishArtifact, readMakers } from './makers.ts';

const project = { name: 'studev', id: 'makers-y6jpnwm3oqfa' };
const revision = process.env.GITHUB_SHA;
const ref = 'refs/heads/main';

function requireCurrentWebBuild() {
    const { GITHUB_ACTIONS, GITHUB_REPOSITORY, GITHUB_WORKFLOW_REF, GITHUB_REF } = process.env;
    if (GITHUB_ACTIONS !== 'true' || GITHUB_REPOSITORY !== product.repository
        || GITHUB_WORKFLOW_REF !== product.repository + '/.github/workflows/deploy.yml@' + GITHUB_REF
        || !revision || !/^[a-f0-9]{40}$/.test(revision)) {
        throw new Error('Use the StuDev production Deploy workflow.');
    }
    const git = (args: string[]) => execFileSync('git', args, {
        encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (git(['rev-parse', 'HEAD']) !== revision) throw new Error('Web build checkout changed.');
    const [head, branch] = git(['ls-remote', '--exit-code', 'origin', ref]).split('\t');
    if (branch !== ref || !head || !/^[a-f0-9]{40}$/.test(head)) throw new Error('Could not verify main.');
    if (head !== revision) {
        git(['fetch', '--no-tags', '--depth=1', 'origin', head]);
        // Campus copy has its own publication and does not change this web build.
        git(['diff', '--quiet', '--no-renames', revision, head, '--', '.', ':(exclude)campus/guide.json']);
    }
}

const temp = process.env.RUNNER_TEMP;
const token = process.env.EDGEONE_API_TOKEN;
if (!temp || !token) throw new Error('The web workflow has no staging directory or publishing credential.');
requireCurrentWebBuild();
const makers = new Makers({ token, region: 'china', timeout: 180 });
try {
    const actual = await readMakers(() => makers.projects.get({ projectId: project.id }));
    if (actual.projectId !== project.id || actual.name !== project.name || actual.provider !== 'Upload') {
        throw new ValidationError('Unexpected web deployment target.');
    }
} catch (error) {
    throw publicationError(error, 'look up project');
}

const script = (await readFile('dist/index.html', 'utf8')).match(/\/_astro\/[^" ]+\.js/)?.[0];
if (!script) throw new Error('The tested homepage has no entry script.');
const expected = await Promise.all(['/deployment.txt', '/app-release.json', script].map(async path =>
    ({ path, bytes: await readFile('dist' + path) })));
const production = new URL(product.origin);

async function response(origin: URL, path: string, cookie?: string) {
    const url = new URL(path, origin);
    return fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error',
        headers: { 'Cache-Control': 'no-cache', ...(cookie ? { Cookie: cookie } : {}) } });
}

async function verifyAssets(origin: URL, cookie?: string) {
    await Promise.all(expected.map(async ({ path, bytes }) => {
        const actual = await response(origin, path, cookie);
        if (!actual.ok || !Buffer.from(await actual.arrayBuffer()).equals(bytes)) {
            throw new Error('The published asset does not match the build.');
        }
    }));
}

async function waitFor(read: () => Promise<void>, attempts: number) {
    for (let attempt = 1; ; attempt++) {
        try { await read(); return; }
        catch {
            // A failed fetch can carry the signed preview URL in its error chain.
            if (attempt === attempts) throw new Error('The published site did not match the build in time.');
            await pause(10_000);
        }
    }
}

async function currentProduction() {
    const page = await readMakers(() => makers.deployments.list({ projectId: project.id, page: 0, pageSize: 50,
        order: { field: 'createdOn', direction: 'desc' } }));
    const active = page.items.filter(row => row.usedInProd && row.env === 'Production' && row.status === 'Success');
    if (active.length !== 1 || !active[0]!.deploymentId) throw new Error('Could not identify the active production deployment.');
    return active[0]!.deploymentId;
}

async function readMarker() {
    const result = await response(production, '/deployment.txt');
    const marker = (await result.text()).trim();
    if (!result.ok || !/^[a-f0-9]{64}$/.test(marker)) throw new Error('Could not verify the production identity.');
    return marker;
}

const previous = await currentProduction();
const previousMarker = await readMarker();
const artifact = { directory: '.edgeone', config: 'edgeone.json' };
const previewId = await publishArtifact(artifact, temp, project, token, 'preview');
const preview = await readMakers(() => makers.deployments.wait({ projectId: project.id, deploymentId: previewId }));
if (preview.projectId !== project.id || preview.env !== 'Preview' || preview.status !== 'Success' || !preview.previewUrl) {
    throw new Error('Makers did not confirm a preview URL for this deployment.');
}
let previewOrigin: URL;
try { previewOrigin = new URL(preview.previewUrl); }
catch { throw new Error('Makers returned an invalid preview URL.'); }
if (previewOrigin.protocol !== 'https:' || previewOrigin.username || previewOrigin.password
    || !/(^|\.)edgeone\.(cool|app|site|link|ai|run)$/.test(previewOrigin.hostname)) {
    throw new Error('Makers returned an unexpected preview origin.');
}
await waitFor(async () => {
    const session = await fetch(previewOrigin, { signal: AbortSignal.timeout(10_000), redirect: 'manual' });
    const cookie = session.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    if (!session.ok && !(session.status >= 300 && session.status < 400 && cookie)) {
        throw new Error('Makers did not authorize preview access.');
    }
    await verifyAssets(previewOrigin, cookie);
}, 18);
console.log('Makers preview served the tested deployment marker, app release and entry script.');

async function verifyPlatform() {
    const [config, roster] = await Promise.all([
        response(production, '/api/platform/auth/config'),
        response(production, '/api/platform/public/roster'),
    ]);
    if (!config.ok || !roster.ok || (await config.json()).registrationEnabled !== true) {
        throw new Error('The production platform did not pass the public read checks.');
    }
    const people: unknown = await roster.json();
    if (typeof people !== 'object' || people === null || Array.isArray(people)) {
        throw new Error('The public roster did not return its expected envelope.');
    }
}

if (await currentProduction() !== previous) throw new Error('Production changed while the preview was being verified.');
const deployment = await deployDirectory(makers.deployments, async () => {
    requireCurrentWebBuild();
    return publishArtifact(artifact, temp, project, token);
}, project.id, requireCurrentWebBuild);
console.log('Makers confirmed StuDev production deployment:', deployment);
try {
    await waitFor(async () => {
        await verifyAssets(production);
        await verifyPlatform();
    }, 24);
} catch {
    if (await currentProduction() !== deployment) throw new Error('Production changed before rollback; compare the active site.');
    const receipt = await makers.deployments.revert({ projectId: project.id, deploymentId: previous });
    if (receipt.deploymentId !== previous) throw new Error('Makers did not confirm the rollback target.');
    await waitFor(async () => {
        if (await readMarker() !== previousMarker) throw new Error('The previous deployment is not visible yet.');
        await verifyPlatform();
    }, 24);
    throw new Error('The new production site failed verification. The previous deployment was restored and verified.');
}
console.log('StuDev public assets and both platform runtimes match the production deployment.');
