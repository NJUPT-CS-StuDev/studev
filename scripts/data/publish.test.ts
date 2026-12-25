import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import manuscript from '../../campus/guide.json' with { type: 'json' };
import { checkProductionWorkflow } from './production-context';
import { AuthError, MakersError, UploadError } from '@edgeone/makers-sdk';
import { deployDirectory, publicationError, publishArtifact, readReceipt, submitSealedArchive, uploaderProgress } from '../release/makers';
import { publishFullV5, officialTransport } from './publish';
import { readGuide } from './package-facts';
import { v5Fixture } from './test-v5-fixture';

it('retains only fixed CLI stages across split output and truncation', () => {
    const progress = uploaderProgress();
    expect(progress.label()).toBe('no-recognised-marker');
    progress.observe('stdout', 'Using Proj');
    progress.observe('stdout', 'ect ID: private-url');
    progress.observe('stderr', 'x'.repeat(32000));
    expect(progress.label()).toBe('project');
    progress.observe('stdout', 'Creating deployment in production');
    progress.observe('stdout', 'Pages Deploy');
    expect(progress.label()).toBe('create');
});

it('classifies an explicit duration timeout without exposing an unrecognised provider message', () => {
    try { readReceipt('site', 1, JSON.stringify({status:'error', error:'timeout of 15000ms exceeded'}), ''); }
    catch (e) { expect(publicationError(e, 'upload').message).toContain('ETIMEDOUT'); return; }
    throw new Error('timeout accepted');
});

it('separates the initial name lookup from the confirmed project and reads official HTTP envelopes', () => {
    const p = uploaderProgress();
    p.observe('stdout', 'Project existing. Using existing project.'); expect(p.label()).toBe('preflight-project');
    p.observe('stdout', 'Deploying campus-site.zip to project official'); expect(p.label()).toBe('entry-path');
    p.observe('stdout', 'Validating API endpoint...'); expect(p.label()).toBe('endpoint');
    p.observe('stdout', 'Using Project ID: confirmed'); expect(p.label()).toBe('project');
    const error = (reason: string) => {
        try { readReceipt('site', 1, JSON.stringify({status: 'error', error: reason}), ''); }
        catch (e) { return publicationError(e, 'upload').message; }
        throw new Error('failed upload accepted');
    };
    expect(error('API request failed (503): private message')).toContain('HTTP 503, APIRequest');
    expect(error('connect ECONNREFUSED private host')).toContain('ECONNREFUSED');
    expect(error('Validating API endpoint...')).not.toContain('EndpointCheck');
});

it('uses only the sealed archive and the exact production project through the default official SDK', async () => {
    expect(officialTransport(undefined)).toBe('sdk');
    expect(officialTransport('cli')).toBe('cli');
    expect(() => officialTransport('auto')).toThrow();
    const deploy = vi.fn(async (input: any) => { input.onUploadProgress(); return {deploymentId:'dp-sealed',projectId:input.projectId,env:input.env}; });
    await expect(submitSealedArchive({deploy} as any, '/safe/campus-site.zip', 'fixed')).resolves.toBe('dp-sealed');
    expect(deploy).toHaveBeenCalledOnce();
    expect(deploy.mock.calls[0]![0]).toMatchObject({projectId:'fixed',env:'Production',artifact:{archive:'/safe/campus-site.zip'},wait:false});
});
it('rejects a wrong project, wrong environment or missing explicit SDK receipt', async () => {
    for (const r of [{deploymentId:'ok',projectId:'other',env:'Production'},{deploymentId:'ok',projectId:'fixed',env:'Preview'},{deploymentId:'',projectId:'fixed',env:'Production'},{projectId:'fixed',env:'Production'}])
        await expect(submitSealedArchive({deploy:async()=>r} as any, '/safe/campus-site.zip', 'fixed')).rejects.toThrow();
});

const { help = {}, ...guide } = manuscript as Record<string, unknown>;

it('rejects duplicate names in authored guidance including escaped keys, nested fields and repeated semesters', async () => {
    const original = await readFile('campus/guide.json', 'utf8');
    expect(readGuide(original)).toEqual({ guide, help });
    for (const omitted of [{}, { help: {} }]) expect(readGuide(JSON.stringify({ ...guide, ...omitted }))).toEqual({ guide, help: {} });
    for (const invalid of [null, [], { examStartLcoal: '错字' }, { graph: false }, { graph: ' ' }, { labSource: 'a\nb' }])
        expect(() => readGuide(JSON.stringify({ ...guide, help: invalid }))).toThrow(/Invalid campus/);
    for (const [field, repeated] of [
        ['"title"', '"t\\u0069tle":"old","title"'],
        ['"registrar"', '"registrar":{},"registrar"'],
        ['"label"', '"label":"old","label"'],
        ['"notices"', '"notices":{},"notices"'],
    ] as const) expect(() => readGuide(original.replace(field, repeated))).toThrow(/Duplicate key/);
    expect(() => readGuide('{"notices":{"2026-2027-1":[],"2026-2027-1":[]}}')).toThrow(/Duplicate key/);
    for (const invalid of ['\0', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029']) {
        expect(() => readGuide(JSON.stringify({ ...guide, title: '新' + invalid + '稿' }))).toThrow(/Invalid campus/);
    }
});

it('keeps the failure stage and HTTP status without copying signed URLs or temporary credentials into the error', () => {
    const privateMessage = 'https://example.test/path?signature=private-stub';
    const failure = new UploadError(privateMessage, { httpStatus: 503, code: privateMessage });
    expect(publicationError(failure, 'upload').message).toBe('Makers did not confirm success (upload, UploadError, HTTP 503). Check the project before retrying');
    expect(publicationError(new Error(privateMessage), 'create deployment').message).toBe('Makers did not confirm success (create deployment). Check the project before retrying');
    expect(publicationError(new AuthError(privateMessage, { httpStatus: 403 }), 'look up project').message).toContain('look up project, AuthError, HTTP 403');
});

it('accepts only a matching CLI receipt and drops private diagnostics', () => {
    const secret = 'https://example.test/path?signature=private-stub';
    const success = JSON.stringify({ projectId: 'existing', deploymentId: 'dp123', status: 'success', url: secret });
    expect(readReceipt('existing', 0, 'log\n' + success + '\n', '').deploymentId).toBe('dp123');
    expect(() => readReceipt('other', 0, success, '')).toThrow('invalid receipt');
    expect(() => readReceipt('other', 1, success, secret)).toThrow('invalid receipt');
    expect(() => readReceipt('existing', 0, success.replace('dp123', secret), '')).toThrow('invalid receipt');
    expect(() => readReceipt('existing', 1, success, secret)).toThrow('unconfirmed deployment');
    expect(() => readReceipt('existing', 1, secret + '522', '')).toThrow('unconfirmed deployment');
    expect(() => readReceipt('existing', 1, secret, 'Request failed with status code 522')).toThrow('gateway timeout');
});

it.each([
    ['Invalid EDGEONE_PAGES_API_TOKEN. Please provide a valid API token', 'EndpointCheck'],
    ['Cannot find module /private/operator/path', 'CLI'],
    ['Failed to retrieve Project ID after get/create.', 'TargetProject'],
    ['Failed to get COS temp token', 'COS'],
    ['Failed to create deployment: private provider detail', 'APIRequest'],
    ['unrecognized provider wording', 'NoReceipt'],
])('exposes a fixed category, not the raw uploader message: %s', (reason, category) => {
    let raised: unknown;
    try { readReceipt('target', 1, JSON.stringify({status:'error', error: reason + ' https://example.test/?private=1'}), ''); }
    catch (error) { raised = error; }
    const safe = publicationError(raised, 'create deployment').message;
    expect(safe).toContain(category);
    expect(safe).not.toMatch(/private|example\\.test/);
});

it.each(['delayed', 'lost', 'unchanged', 'reset', 'unavailable', 'competing', 'moving', 'pending', 'upload', 'wait', 'stale', 'rejected', 'mismatch'] as const)(
    'reconciles an unconfirmed production receipt (%s)', async scenario => {
        const projectId = 'existing';
        const previous = { projectId, env: 'Production', deploymentId: 'old', status: 'Success', usedInProd: true };
        const next = { ...previous, deploymentId: 'new' };
        const gateway = new MakersError('untrusted provider body', { httpStatus: 522 });
        let queries = 0;
        const listAll = async function* () {
            queries++;
            yield { ...previous, status: scenario === 'pending' ? 'Process' : 'Success',
                usedInProd: !(queries > 1 && scenario === 'moving' || queries > 2 && scenario === 'lost') };
            if (queries > 1 && scenario === 'competing') { yield next; yield { ...next, deploymentId: 'other' }; }
            if (queries > 2 && (scenario === 'delayed' || scenario === 'lost')) yield next;
            if (queries > 1) yield { ...next, env: 'Preview', deploymentId: 'preview' };
        };
        let count = 0;
        const deploy = vi.fn(async () => {
            count++;
            if (scenario === 'lost') return readReceipt(projectId, 1, '', 'response interrupted').deploymentId;
            if (scenario === 'reset' && count === 1) return readReceipt(projectId, 1, '{"error":"read ECONNRESET"}', '').deploymentId;
            if (scenario === 'upload') throw new UploadError('upload failed');
            if (scenario === 'rejected') throw new AuthError('forbidden', { httpStatus: 403 });
            if (scenario === 'unavailable' || (count === 1 && scenario !== 'wait' && scenario !== 'mismatch')) throw gateway;
            return next.deploymentId;
        });
        const wait = vi.fn(async () => {
            if (scenario === 'wait') throw gateway;
            return scenario === 'mismatch' ? previous : next;
        });
        const fence = vi.fn(() => { if (scenario === 'stale') throw new Error('main moved'); });
        const delay = vi.fn(async (_ms: number) => {});
        const result = deployDirectory({ listAll, wait }, deploy, projectId, fence, delay);
        if (scenario === 'delayed' || scenario === 'lost' || scenario === 'unchanged' || scenario === 'reset') {
            await expect(result).resolves.toBe('new');
            expect(wait).toHaveBeenCalledExactlyOnceWith({ projectId, deploymentId: 'new' });
            expect(delay.mock.calls).toEqual([[15000], [45000]]);
        } else {
            await expect(result).rejects.toThrow(/Makers did not confirm success/);
            expect(wait).toHaveBeenCalledTimes(scenario === 'wait' ? 4 : scenario === 'mismatch' ? 1 : 0);
        }
        const writes = { pending: 0, unavailable: 4, unchanged: 2, reset: 2 } as Record<string, number>;
        expect(deploy).toHaveBeenCalledTimes(writes[scenario] ?? 1);
        expect(fence).toHaveBeenCalledTimes(scenario === 'unavailable' ? 3 : ['stale', 'unchanged', 'reset'].includes(scenario) ? 1 : 0);
    });

it('retries an interrupted history or status read without repeating a write', async () => {
    const gateway = new MakersError('internal URL', { httpStatus: 522 });
    const row = { projectId: 'site', env: 'Production', deploymentId: 'new', status: 'Success' };
    let reads = 0;
    const listAll = async function* () {
        if (++reads === 1) throw gateway;
        if (reads > 2) yield row;
    };
    const wait = vi.fn().mockRejectedValueOnce(gateway).mockResolvedValue(row);
    const submit = vi.fn(async () => { throw gateway; });
    const result = await deployDirectory({ listAll, wait }, submit, 'site', vi.fn(), async () => {});
    expect(result).toBe('new');
    expect(wait).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledOnce();
});

it('reports only fixed diagnostic categories for a failed upload', () => {
    const error = 'The account storage limit is 5 GiB https://secret.invalid/?key=private';
    const read = () => { try { readReceipt('site', 1, JSON.stringify({ error }), ''); } catch (e) { return publicationError(e, 'upload'); } };
    expect(read()?.message).toBe('Makers did not confirm success (upload, UploadError, StorageLimit). Check the project before retrying');
});

async function startSite() {
    const requests: { path: string; encoding?: string; range?: string; cache?: string; live: boolean }[] = [];
    let published: string | undefined;
    let intercept: (path: string, reads: number, inPublished: boolean) => { value?: string | Buffer; status?: number; headers?: Record<string, string> } | undefined =
        () => undefined;
    const server = createServer(async (request, response) => {
        const path = decodeURIComponent(new URL(request.url!, 'http://127.0.0.1').pathname);
        requests.push({ path, encoding: request.headers['accept-encoding'], range: request.headers.range, cache: request.headers['cache-control'], live: !!published });
        const forced = intercept(path, requests.filter(row => row.path === path).length, !!published);
        try {
            const payload = forced?.value ?? (published ? await readFile(join(published, path)) : undefined);
            const bytes = payload === undefined ? Buffer.alloc(0) : Buffer.from(payload);
            const partial = request.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
            if (partial && !forced?.status) {
                const offset = Number(partial[1]), last = Number(partial[2]);
                response.writeHead(206, {
                    'Content-Range': `bytes ${offset}-${last}/${bytes.length}`, 'Content-Length': last - offset + 1, 'Content-Type': 'application/octet-stream',
                    'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length', ...forced?.headers,
                }).end(bytes.subarray(offset, last + 1));
            } else response.writeHead(forced?.status ?? (payload === undefined ? 404 : 200), {
                'Content-Length': bytes.length, ...forced?.headers,
            }).end(bytes);
        } catch { response.writeHead(404).end(); }
    });
    await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing loopback address');
    return {
        origin: `http://127.0.0.1:${address.port}`, requests,
        replaceWith(value: string) { published = value; },
        change(handler: typeof intercept) { intercept = handler; },
        async close() { server.closeAllConnections(); await new Promise<void>(ok => server.close(() => ok())); },
    };
}

const pending: (() => Promise<void>)[] = [];
const calendar = (title: string) => JSON.stringify({ terms: [], guide: { ...guide, title }, help });
afterEach(async () => { while (pending.length) await pending.pop()!(); });
async function work() {
    const base = await mkdtemp(join(tmpdir(), 'studev-publish-'));
    pending.push(() => rm(base, { recursive: true, force: true }));
    const network = await startSite();
    pending.push(network.close);
    const root = join(base, 'source');
    const { files, snapshot } = v5Fixture('publish');
    const calendarPath = `${snapshot.base}/calendar.json`;
    snapshot.core.push(calendarPath);
    const input = { ...files, [calendarPath]: calendar('新通知'),
        [`${snapshot.search_base}/manifest.json`]: '{}', [`${snapshot.knowledge_base}/knowledge.json`]: '{}' };
    snapshot.all = Object.keys(input);
    for (const [path, value] of Object.entries(input)) {
        const spot = join(root, 'public', path);
        await mkdir(dirname(spot), { recursive: true });
        await writeFile(spot, value);
    }
    network.requests.length = 0;
    const deploy = vi.fn(async (site: string, project: { name: string; id: string }) => {
        expect(await readFile(join(site, 'index.html'), 'utf8')).toContain('<title>StuDev data</title>');
        expect(project).toEqual({ name: 'studev-data', id: 'makers-inwfqx2u0ewy' });
        await expect(access(join(site, '.edgeone'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(access(join(site, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(access(join(site, 'app-release.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        const { headers } = JSON.parse(await readFile(join(site, 'edgeone.json'), 'utf8'));
        for (const path of ['/campus-release-v5.json', '/campus-pointer-v5.json']) {
            const locator = headers.find((rule: { source: string }) => rule.source === path);
            expect(locator.headers).toContainEqual({ key: 'Access-Control-Allow-Origin', value: '*' });
            expect(locator.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' });
        }
        expect(headers.find((rule: { source: string }) => rule.source === snapshot.twin.pack.url).headers)
            .toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable, no-transform' });
        for (const path of ['campus-release.json', 'campus-pointer.json']) {
            await expect(access(join(site, path))).rejects.toMatchObject({ code: 'ENOENT' });
        }
        network.replaceWith(site);
        return 'mock-only';
    });
    const options = { snapshot, root, tempBase: join(base, 'pending-build'),
        origin: network.origin, deploy, fence: vi.fn(), visibleWithinMs: 0 };
    return { ...network, options, deploy };
}
it('publishes one snapshot and checks both locators and two actual HTTP ranges', async () => {
    const { options, deploy, requests } = await work();
    const result = await publishFullV5(options);
    expect(result).toMatchObject({ deploymentId: 'mock-only', files: options.snapshot.all.length });
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(options.fence).toHaveBeenCalledOnce();
    expect(requests.every(row => row.live)).toBe(true);
    expect(requests.slice(0, 2).map(row => row.path).sort()).toEqual(['/campus-pointer-v5.json', '/campus-release-v5.json']);
    expect(requests.some(row => row.path === options.snapshot.base + '/calendar.json')).toBe(true);
    expect(await readdir(join(options.root, '.data'))).toEqual([]);
    expect(requests.filter(row => row.path === options.snapshot.twin.pack.url && row.range)).toHaveLength(2);
    expect(requests.some(row => row.path === '/app-release.json')).toBe(false);
    // Node may append another identity for a Range request.
    expect(requests.filter(row => !row.encoding || !row.encoding.split(',').every(value => value.trim() === 'identity')
        || !row.cache?.includes('no-cache'))).toEqual([]);
    expect((await readdir(dirname(deploy.mock.calls[0]![0]))).sort()).toEqual(['published.json', 'site']);
});

it.each(['locked checkout', 'missing source', 'v5 source alias', 'main moved'] as const)(
    'stops before the deploy call for %s',
    async scenario => {
        const { options, deploy } = await work();
        if (scenario === 'locked checkout') await mkdir(join(options.root, '.data', 'campus-data-publish.lock'), { recursive: true });
        if (scenario === 'main moved') options.fence.mockImplementation(() => { throw new Error('stale commit'); });
        if (scenario === 'missing source') await rm(join(options.root, 'public', options.snapshot.twin.pack.url));
        if (scenario === 'v5 source alias') {
            const mirror = join(options.root, 'public', options.snapshot.knowledge_base);
            const elsewhere = join(options.root, 'another');
            await mkdir(elsewhere, { recursive: true });
            for (const name of await readdir(mirror)) await writeFile(join(elsewhere, name), await readFile(join(mirror, name)));
            await rm(mirror, { recursive: true });
            await symlink(elsewhere, mirror, 'junction');
        }
        await expect(publishFullV5(options)).rejects.toThrow({
            'locked checkout': 'already locked',
            'missing source': 'ENOENT',
            'v5 source alias': 'invalid v5 resource file',
            'main moved': 'stale commit',
        }[scenario]);
        expect(deploy).not.toHaveBeenCalled();
    });

it.each(['maker failure', 'public asset drift', 'same-size stale guide', 'missing pointer', 'redirect', 'wrong inventory', 'bad pack status', 'compressed pack range'] as const)(
    'never retries deploy or records a verified publication after %s',
    async scenario => {
        const { options, deploy, change, requests } = await work();
        if (scenario === 'maker failure') deploy.mockRejectedValue(new Error('mock maker returned error'));
        if (scenario === 'public asset drift') change(path => path === options.snapshot.search_base + '/manifest.json' ? { value: 'corrupt' } : undefined);
        if (scenario === 'same-size stale guide') {
            const stale = calendar('旧通知');
            expect(Buffer.byteLength(stale)).toBe(Buffer.byteLength(calendar('新通知')));
            change(path => path === options.snapshot.base + '/calendar.json' ? { value: stale } : undefined);
        }
        if (scenario === 'missing pointer') change(path => path === '/campus-pointer-v5.json' ? { status: 404 } : undefined);
        if (scenario === 'redirect') change(path => path === '/campus-release-v5.json' ? { status: 302, headers: { location: '/' } } : undefined);
        if (scenario === 'wrong inventory') change(path => path === '/campus-release-v5.json'
            ? { value: JSON.stringify({ ...options.snapshot, all: options.snapshot.all.slice(1) }) } : undefined);
        if (scenario === 'bad pack status') change((path, _, live) => live && path === options.snapshot.twin.pack.url ? { status: 200 } : undefined);
        if (scenario === 'compressed pack range') change((path, _, live) => live && path === options.snapshot.twin.pack.url ? { headers: { 'Content-Encoding': 'gzip' } } : undefined);
        await expect(publishFullV5(options)).rejects.toThrow('production publication could not be verified');
        expect(deploy).toHaveBeenCalledTimes(1);
        expect(await readdir(dirname(deploy.mock.calls[0]![0]))).toEqual(['site']);
        if (scenario === 'maker failure') expect(requests.every(row => !row.live)).toBe(true);
    });

it('waits for the matching pointer without a second deployment', async () => {
    const { options, deploy, change, requests } = await work();
    let stale = 2;
    change((path, _, live) => live && path === '/campus-pointer-v5.json' && stale-- > 0 ? { value: '{}' } : undefined);
    const result = await publishFullV5({ ...options, visibleWithinMs: 5_000 });
    expect(result.deploymentId).toBe('mock-only');
    expect(deploy).toHaveBeenCalledTimes(1);
    const live = requests.filter(row => row.live).map(row => row.path);
    const pointer = '/campus-pointer-v5.json';
    expect(live.filter(path => path === pointer)).toHaveLength(3);
    expect(live.filter(path => path === options.snapshot.twin.pack.url)).toHaveLength(2);
}, 20_000);

it('only allows production publication from the main data workflow', () => {
    const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'NJUPT-CS-StuDev/studev', GITHUB_REF: 'refs/heads/main',
        GITHUB_WORKFLOW_REF: 'NJUPT-CS-StuDev/studev/.github/workflows/data.yml@refs/heads/main',
        GITHUB_SHA: '0'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', RUNNER_TEMP: tmpdir() };
    expect(checkProductionWorkflow(env)).toBe(env.GITHUB_SHA);
    for (const change of [{}, { GITHUB_REF: 'refs/heads/twin-map' }, { GITHUB_WORKFLOW_REF: 'other' }, { GITHUB_RUN_ID: '../x' }]) {
        if (!Object.keys(change).length) expect(() => checkProductionWorkflow(change)).toThrow('serialized data.yml');
        else expect(() => checkProductionWorkflow({ ...env, ...change })).toThrow('serialized data.yml');
    }
});

it('retries the same archive with a fresh fixed-project CLI workspace', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'makers-upload-test-'));
    pending.push(() => rm(folder, { recursive: true, force: true }));
    const archive = join(folder, 'site.zip');
    await writeFile(archive, 'sealed build');
    await writeFile(join(folder, 'npx-cli.js'), `const fs = require('node:fs');
        const link = JSON.parse(fs.readFileSync('.edgeone/project.json', 'utf8'));
        const archive = process.argv[7];
        if (fs.readFileSync(archive, 'utf8') !== 'sealed build' || link.Name !== 'studev') process.exit(1);
        console.log(JSON.stringify({
            status: 'success',
            projectId: link.ProjectId,
            deploymentId: require('node:path').basename(process.cwd()),
        }));`);
    const project = { name: 'studev', id: 'fixed-project' };
    vi.stubEnv('npm_execpath', join(folder, 'npm-cli.js'));
    try {
        const first = await publishArtifact({ archive }, folder, project, 'test-token');
        const second = await publishArtifact({ archive }, folder, project, 'test-token');
        expect(first.deploymentId).not.toBe(second.deploymentId);
    } finally {
        vi.unstubAllEnvs();
    }
});

it('lets Makers package the generated full-stack directory in preview mode', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'makers-directory-test-'));
    pending.push(() => rm(folder, { recursive: true, force: true }));
    const directory = join(folder, '.edgeone');
    const config = join(folder, 'edgeone.json');
    await mkdir(join(directory, 'assets'), { recursive: true });
    await writeFile(join(directory, 'assets', 'deployment.txt'), 'tested');
    await writeFile(config, '{}');
    await writeFile(join(folder, 'npx-cli.js'), `const fs = require('node:fs');
        const path = require('node:path');
        const directory = process.argv[7];
        if (path.basename(directory) !== '.edgeone' || process.argv[11] !== 'preview'
            || fs.readFileSync(path.join(directory, 'assets', 'deployment.txt'), 'utf8') !== 'tested'
            || fs.readFileSync('edgeone.json','utf8') !== '{}') process.exit(1);
        console.log(JSON.stringify({ status: 'success', projectId: 'site', deploymentId: 'preview1',
            url: 'https://site.edgeone.cool/?eo_token=private-example' }));`);
    vi.stubEnv('npm_execpath', join(folder, 'npm-cli.js'));
    try {
        const receipt = await publishArtifact({ directory, config }, folder, { id: 'site', name: 'studev' }, 'test-token', 'preview');
        expect(receipt.deploymentId).toBe('preview1');
        expect(receipt.url).toContain('eo_token=');
    } finally {
        vi.unstubAllEnvs();
    }
});
