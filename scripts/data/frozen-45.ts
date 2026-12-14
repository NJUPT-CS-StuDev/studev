import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { LEGACY_CAMPUS_POINTER_PATH, LEGACY_CAMPUS_RELEASE_PATH, resourceAt } from '../../src/campus/world/release.ts';

export const FROZEN_45_FORMAT = 'studev-frozen-4.5/1';
const MAX_LOCATOR_BYTES = 8 * 1024 * 1024;
const MAX_ASSET_BYTES = 256 * 1024 * 1024;
const MAX_TREE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_FILES = 25_000;
const roots = [LEGACY_CAMPUS_RELEASE_PATH, LEGACY_CAMPUS_POINTER_PATH] as const;
type LegacyPath = typeof roots[number];
export type LegacyAnchors = Readonly<Pick<Frozen45, 'origin' | 'files'>>;
type LegacyEntry = FrozenFile & { body: Buffer };
const components = { base: 'data', map_base: 'space', knowledge_base: 'knowledge',
    search_base: 'search', texts_base: 'texts', search_stable_base: 'search' } as const;
const pointerKeys = ['version', 'built_at', 'teaching', 'exams', 'labs', 'rooms', 'map_version', 'data_version', 'knowledge_version',
    ...Object.keys(components), 'formats', 'twin'];
type ObjectValue = Record<string, unknown>;
const object = (data: unknown): data is ObjectValue => data !== null && typeof data === 'object' && !Array.isArray(data);
const stringList = (data: unknown): data is string[] => Array.isArray(data) && data.every(item => typeof item === 'string');
const collidesAs = (path: string) => path.normalize('NFC').toLowerCase();

export interface FrozenFile { path: string; bytes: number; sha256: string }
export interface Frozen45 { format: typeof FROZEN_45_FORMAT; origin: string; files: FrozenFile[] }
interface LegacyPaths {
    all: string[];
    size: number | undefined;
    bases: Record<keyof typeof components, string | undefined>;
}
const names = (files: FrozenFile[]) => files.map(file => file.path);
const disk = (folder: string, path: string) => join(folder, path.slice(1));

export const frozen45Directory = (root = process.cwd()) => resolve(root, process.env.STUDEV_FROZEN_45_DIR || '.data/frozen-4.5');

function literalPath(path: string) {
    // Keep the exact Unicode and literal # or % spelling for the manifest and HTTP
    // encoder. Disallow traversal, platform aliases and the app-host locator.
    const segments = path.split('/').slice(1);
    if (!path.startsWith('/') || path.toLowerCase() === '/app-release.json' || path.length > 4096 || !segments.length
        || segments.some(piece => !piece || Buffer.byteLength(piece) > 255 || /[\\<>:"|?*\x00-\x1f]/.test(piece) || /[ .]$/.test(piece)
            || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(piece))) {
        throw new Error(`unsafe frozen 4.5 path: ${path}`);
    }
    return path;
}

function exactUnique(paths: string[]) {
    const keys = new Set<string>();
    for (const path of paths) {
        const identity = collidesAs(literalPath(path));
        if (keys.has(identity)) throw new Error(`duplicate or aliased frozen 4.5 path: ${path}`);
        keys.add(identity);
    }
    return [...paths].sort();
}

function legacyPaths(release: unknown, pointer: unknown): LegacyPaths {
    if (!object(release) || !object(pointer) || typeof release.version !== 'string'
        || !/^[A-Za-z0-9._-]+$/.test(release.version) || /^v5-/i.test(release.version) || release.base !== '/data/' + release.version
        || !object(release.formats) || release.formats.models !== 'models-planes-v1'
        || release.formats.search !== 'wasm-search-bundle-v6' || release.formats.twin !== undefined || release.formats.wayfind !== undefined
        || release.twin !== undefined || typeof release.built_at !== 'string' || !Number.isFinite(Date.parse(release.built_at))
        || ![release.map_version, release.data_version, release.knowledge_version]
            .every(value => typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value))
        || !stringList(release.all) || !release.all.length || release.all.length > MAX_FILES || !stringList(release.core)) {
        throw new Error('the release is not a valid legacy 4.5 snapshot');
    }
    if (!pointerKeys.every(key => isDeepStrictEqual(release[key], pointer[key]))) {
        throw new LegacyDrift('the frozen root release and pointer do not describe the same legacy 4.5 snapshot');
    }
    const entries = Object.entries(components).map(([key, group]) => {
        const path = release[key];
        if (path === undefined && key === 'search_stable_base') return [key, undefined];
        if (typeof path !== 'string' || !new RegExp(`^/${group}/(?!v5-)[A-Za-z0-9._-]+$`).test(path)) {
            throw new Error(`unexpected frozen 4.5 component: ${key}`);
        }
        return [key, literalPath(path)];
    });
    const bases = Object.fromEntries(entries) as LegacyPaths['bases'];
    const values = Object.values(bases).filter((path): path is string => path !== undefined);
    const all = exactUnique(release.all);
    const listed = new Set(all);
    if (new Set(values).size !== values.length || !values.every(base => all.some(path => path.startsWith(base + '/')))
        || !all.every(path => values.some(base => path.startsWith(base + '/'))) || !release.core.every(path => listed.has(path))) {
        throw new Error('incomplete or outside frozen 4.5 component inventory');
    }
    if (release.bytes !== undefined && (typeof release.bytes !== 'number' || !Number.isSafeInteger(release.bytes) || release.bytes <= 0 || release.bytes > MAX_TREE_BYTES)) {
        throw new Error('invalid frozen 4.5 declared byte count');
    }
    return { all, size: release.bytes as number | undefined, bases };
}

function json(bytes: Buffer, path: string): unknown {
    try { return JSON.parse(bytes.toString('utf8')); }
    catch (error) { throw new Error(`invalid frozen metadata: ${path}`, { cause: error }); }
}

/** Check the actual 4.5 bundle references, not arbitrary links in articles. */
async function checkReferences(folder: string, legacy: LegacyPaths, origin: string) {
    const listed = new Set(legacy.all);
    const requireFile = (path: string) => {
        if (!listed.has(literalPath(path))) throw new Error(`missing frozen 4.5 reference: ${path}`);
        return path;
    };
    const { search_base: search, knowledge_base: knowledge, map_base: map } = legacy.bases;
    const searchPath = requireFile(`${search}/manifest.json`);
    const searchMeta = json(await readFile(disk(folder, searchPath)), searchPath);
    if (!object(searchMeta) || !stringList(searchMeta.packs) || !searchMeta.packs.length) throw new Error('missing frozen search pack inventory');
    const parts = (ref: string, relativeTo: string) => {
        const resource = new URL(ref, resourceAt(relativeTo, origin));
        return resource.origin === origin ? decodeURIComponent(resource.pathname) : undefined;
    };
    for (const pack of searchMeta.packs) {
        const path = parts(pack, searchPath);
        if (!path) throw new Error(`frozen search pack is not same-origin: ${pack}`);
        requireFile(path);
    }
    const knowledgePath = requireFile(`${knowledge}/knowledge.json`);
    const knowledgeMeta = json(await readFile(disk(folder, knowledgePath)), knowledgePath);
    if (!object(knowledgeMeta)) throw new Error('invalid frozen knowledge inventory');
    for (const directory of ['courses', 'topics', 'materials']) {
        const rows = knowledgeMeta[directory];
        if (!Array.isArray(rows)) throw new Error(`missing frozen knowledge ${directory}`);
        for (const row of rows) {
            if (!object(row) || typeof row.path !== 'string' || row.path.startsWith('/')) throw new Error(`invalid frozen knowledge ${directory} path`);
            requireFile(`${knowledge}/${row.path}`);
        }
    }
    for (const stylePath of legacy.all.filter(path => path.startsWith(map + '/') && path.endsWith('/style.json'))) {
        const style = json(await readFile(disk(folder, stylePath)), stylePath);
        if (!object(style)) throw new Error(`invalid frozen map style: ${stylePath}`);
        const at = (ref: string) => parts(ref.replace(/^pmtiles:\/\//, '').replaceAll('{assets}', `${map}/assets`).replaceAll('{data}', `${map}/仙林`), stylePath);
        const check = (ref: unknown, suffix?: string) => {
            if (typeof ref !== 'string') return;
            const path = at(ref);
            if (!path) return; // A separate public host is not part of this data deployment.
            if (/\{[^}]+\}/.test(path)) {
                const pattern = path.split(/(\{[^}]+\})/).map((part, index) => index % 2 ? '[^/]+' : part.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')).join('');
                if (!legacy.all.some(p => new RegExp(`^${pattern}$`).test(p))) throw new Error(`missing frozen 4.5 template assets: ${path}`);
            } else requireFile(path + (suffix || ''));
        };
        check(style.glyphs);
        if (object(style.sources)) for (const source of Object.values(style.sources)) {
            if (object(source)) {
                check(source.url);
                if (stringList(source.tiles)) for (const tile of source.tiles) check(tile);
            }
        }
        const styles = typeof style.sprite === 'string' ? [style.sprite] : Array.isArray(style.sprite)
            ? style.sprite.map(sprite => object(sprite) ? sprite.url : undefined) : [];
        for (const sprite of styles) for (const suffix of ['.json', '.png', '@2x.json', '@2x.png']) check(sprite, suffix);
    }
    // The bundled 4.5 client selects these sheets separately from style.json.
    if (legacy.all.some(path => path.startsWith(`${map}/assets/sprites/`))) {
        for (const theme of ['light', 'dark']) for (const suffix of ['.json', '.png', '@2x.json', '@2x.png']) {
            requireFile(`${map}/assets/sprites/${theme}${suffix}`);
        }
    }
}

const exists = async (path: string) => lstat(path).catch(error => {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
});

/** List only ordinary files. Alias/extra paths must not silently enter an archive. */
export async function exactTree(folder: string, prefix = ''): Promise<string[]> {
    if (!(await lstat(folder)).isDirectory()) throw new Error(`staging directory is an alias: ${folder}`);
    const found: string[] = [];
    for (const entry of await readdir(folder, { withFileTypes: true })) {
        const name = prefix + '/' + entry.name;
        if (entry.isDirectory()) found.push(...await exactTree(join(folder, entry.name), name));
        else if (entry.isFile()) found.push(name);
        else throw new Error(`staging contains a non-regular file: ${name}`);
    }
    return found.sort();
}

export async function bounded<T>(values: Iterable<T>, work: (item: T, signal: AbortSignal) => Promise<void>, concurrency = 6, parent?: AbortSignal) {
    parent?.throwIfAborted();
    const queue = Array.from(values), abort = new AbortController();
    const signal = parent ? AbortSignal.any([abort.signal, parent]) : abort.signal;
    let cursor = 0;
    let failure: unknown;
    await Promise.allSettled(Array.from({ length: concurrency }, async () => {
        try {
            while (!signal.aborted && cursor < queue.length) await work(queue[cursor++]!, signal);
        } catch (error) {
            if (!abort.signal.aborted) { failure = error; abort.abort(error); }
        }
    }));
    parent?.throwIfAborted();
    if (abort.signal.aborted) throw failure;
}

const expectedOrigin = (origin: string) => {
    const url = new URL(origin);
    const loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (url.origin !== origin || (url.protocol !== 'https:' && !loopback)) throw new Error('expected an exact HTTPS data origin');
    return origin;
};

export class IdentityReadError extends Error {
    readonly status: number;
    readonly plainStatus: boolean;
    constructor(status: number, path: string, plainStatus: boolean) {
        super('expected same-origin identity HTTP 200 for ' + path + ' (got ' + status + ')');
        this.status = status;
        this.plainStatus = plainStatus;
    }
}
class LegacyDrift extends Error {}
class LegacyTransferError extends Error {}

export async function identityResponse(origin: string, path: string, signal?: AbortSignal) {
    const url = resourceAt(literalPath(path), expectedOrigin(origin));
    if (new URL(url).origin !== origin) throw new Error('campus read left the configured data origin');
    const timeout = AbortSignal.timeout(120_000);
    const response = await fetch(url, {
        redirect: 'manual', cache: 'no-cache', credentials: 'omit',
        headers: { 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const sameOrigin = response.url === url && !response.redirected;
    const identity = !response.headers.has('Content-Range') && [null, 'identity'].includes(response.headers.get('Content-Encoding'));
    if (response.status !== 200 || !response.body || !sameOrigin || !identity) {
        await response.body?.cancel();
        // Some hosts transform just their 404 error page. It cannot vouch for
        // the presence of an asset; no URL redirect, range or body is followed.
        throw new IdentityReadError(response.status, path, sameOrigin && !response.headers.has('Content-Range'));
    }
    return response;
}

async function fileDigest(path: string, source: Readable, target?: string,
    observe?: (bytes: number) => void, limit = Infinity): Promise<FrozenFile> {
    const digest = createHash('sha256');
    let bytes = 0;
    const account = (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > limit) throw new Error('frozen 4.5 asset exceeds byte limit: ' + path);
        observe?.(chunk.length);
        digest.update(chunk);
    };
    if (target) {
        await pipeline(source, new Transform({
            transform(chunk: Buffer, _, done) {
                try { account(chunk); done(null, chunk); }
                catch (error) { done(error as Error); }
            },
        }), createWriteStream(target, { flags: 'wx' }));
    } else for await (const chunk of source) account(chunk);
    return { path, bytes, sha256: digest.digest('hex') };
}

async function download(origin: string, path: string, signal?: AbortSignal, into?: string,
    observe?: (bytes: number) => void) {
    // Install stream error handlers synchronously after adapting the response.
    // Another concurrent receipt can abort this fetch while opening its directory.
    if (into) await mkdir(dirname(into), { recursive: true });
    const response = await identityResponse(origin, path, signal);
    const stream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>);
    const result = await fileDigest(path, stream, into, observe, MAX_ASSET_BYTES);
    const length = response.headers.get('Content-Length');
    if (length !== null && length !== String(result.bytes)) throw new LegacyTransferError(`frozen HTTP byte count mismatch: ${path}`);
    return result;
}

const matches = (actual: FrozenFile, expected: FrozenFile) =>
    actual.bytes === expected.bytes && actual.sha256 === expected.sha256;

async function atomicCapture(directory: string, origin: string, capture: (site: string) => Promise<Frozen45>, signal?: AbortSignal) {
    directory = resolve(directory);
    await mkdir(dirname(directory), { recursive: true });
    if (await exists(directory)) throw new Error('frozen 4.5 snapshot already exists; do not replace it');
    const lock = directory + '.lock';
    await mkdir(lock);
    let staged: string | undefined;
    try {
        if (await exists(directory)) throw new Error('frozen 4.5 snapshot already exists; do not replace it');
        const pending = staged = await mkdtemp(directory + '.pending-');
        const site = join(pending, 'site');
        await mkdir(site);
        const manifest = await capture(site);
        signal?.throwIfAborted();
        await writeFile(join(pending, 'manifest.json'), JSON.stringify(manifest) + '\n', { flag: 'wx' });
        await verifyFrozen45(pending, origin);
        signal?.throwIfAborted();
        if (await exists(directory)) throw new Error('frozen 4.5 snapshot already exists; do not replace it');
        await rename(pending, directory);
        staged = undefined;
        return manifest;
    } finally {
        if (staged) await rm(staged, { recursive: true, force: true });
        await rmdir(lock);
    }
}

const receipt = (path: string, body: Buffer): LegacyEntry =>
    ({ path, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), body });
const excludeBody = ({ path, bytes, sha256 }: LegacyEntry): FrozenFile => ({ path, bytes, sha256 });

export async function readIdentityBody(origin: string, path: string, signal?: AbortSignal) {
    const response = await identityResponse(origin, path, signal);
    const buffers: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>)) {
        bytes += chunk.length;
        if (bytes > MAX_LOCATOR_BYTES) throw new Error('campus locator exceeds byte limit: ' + path);
        buffers.push(chunk);
    }
    const length = response.headers.get('Content-Length');
    if (length !== null && length !== String(bytes)) throw new LegacyTransferError('campus locator did not transfer completely: ' + path);
    return Buffer.concat(buffers, bytes);
}

async function legacyEntries(read: (path: LegacyPath) => Promise<Buffer>) {
    const release = receipt(roots[0], await read(roots[0]));
    const pointer = receipt(roots[1], await read(roots[1]));
    return { files: [release, pointer], legacy: legacyPaths(json(release.body, release.path), json(pointer.body, pointer.path)) };
}

/** Validate the staged original 4.5 publisher output before any live write. */
export async function inspectStagedLegacy45(site: string, origin: string): Promise<LegacyAnchors> {
    origin = expectedOrigin(origin);
    const { files, legacy } = await legacyEntries(path => readFile(disk(site, path)));
    const allowed = exactUnique([...roots, ...legacy.all, '/.edgeone/project.json', '/edgeone.json', '/index.html']);
    if (!isDeepStrictEqual(await exactTree(site), allowed)) throw new Error('the 4.5 baseline publisher staged a different inventory');
    let bytes = 0;
    await bounded(legacy.all, async path => {
        const info = await lstat(disk(site, path));
        if (!info.isFile() || info.size > MAX_ASSET_BYTES) throw new Error('invalid staged 4.5 asset: ' + path);
        bytes += info.size;
    });
    if (bytes > MAX_TREE_BYTES || legacy.size !== undefined && legacy.size !== bytes) {
        throw new Error('the staged 4.5 baseline byte total disagrees');
    }
    await checkReferences(site, legacy, origin);
    return { origin, files: files.map(excludeBody) };
}

interface ReadLegacyOptions {
    rate: number;
    required?: LegacyAnchors;
    signal?: AbortSignal;
}
async function legacyPass(origin: string, site: string | undefined, options: ReadLegacyOptions): Promise<Frozen45> {
    const { required, signal } = options;
    signal?.throwIfAborted();
    const wait = pace(options.rate);
    const { files: anchors, legacy } = await legacyEntries(async path => {
        await wait(signal);
        return readIdentityBody(origin, path, signal);
    });
    if (required && (required.origin !== origin || !anchors.every(actual => {
        const expected = required.files.find(file => file.path === actual.path);
        return expected !== undefined && matches(actual, expected);
    }))) throw new LegacyDrift('the public 4.5 locators do not name the 4.5 publication from this run');
    if (site) for (const anchor of anchors) await writeFile(disk(site, anchor.path), anchor.body, { flag: 'wx' });
    const receipts = new Map(anchors.map(anchor => [anchor.path, excludeBody(anchor)]));
    let bytes = 0;
    await bounded(legacy.all, async (path, itemSignal) => {
        await wait(itemSignal);
        const result = await download(origin, path, itemSignal, site && disk(site, path), written => {
            bytes += written;
            if (bytes > (legacy.size ?? MAX_TREE_BYTES)) throw new LegacyDrift('legacy 4.5 assets exceed the published byte total');
        });
        receipts.set(path, result);
    }, 6, signal);
    if (legacy.size !== undefined && bytes !== legacy.size) throw new LegacyDrift('the frozen 4.5 byte total does not match the release');
    for (const entry of anchors) {
        await wait(signal);
        if (!matches(receipt(entry.path, await readIdentityBody(origin, entry.path, signal)), entry)) {
            throw new LegacyDrift('legacy release changed while capturing; no freeze was saved');
        }
    }
    if (site) await checkReferences(site, legacy, origin);
    return { format: FROZEN_45_FORMAT, origin, files: [...receipts.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) };
}

/** An explicit operator capture is for offline inspection, never a publication input. */
export async function captureFrozen45(directory: string, origin: string) {
    origin = expectedOrigin(origin);
    return atomicCapture(directory, origin, site => legacyPass(origin, site, { rate: Infinity }));
}

function retryable(error: unknown) {
    return error instanceof LegacyDrift || error instanceof LegacyTransferError
        || error instanceof IdentityReadError && error.plainStatus && [404, 408, 429, 500, 502, 503, 504].includes(error.status)
        || error instanceof Error && (error.name === 'TimeoutError' || error instanceof TypeError && ['fetch failed', 'terminated'].includes(error.message));
}

interface StableLegacyOptions extends Partial<ReadLegacyOptions> {
    attempts?: number;
    delayMs?: number;
    onRetry?: (attempt: number) => void;
}
export async function captureStableLegacy45(directory: string, origin: string, options: StableLegacyOptions = {}) {
    origin = expectedOrigin(origin);
    const { attempts = 3, delayMs = 3000, rate = 24, required, onRetry, signal } = options;
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 3) throw new Error('invalid 4.5 retry budget');
    for (let attempt = 1; ; attempt++) {
        signal?.throwIfAborted();
        try {
            return await atomicCapture(directory, origin, async site => {
                const first = await legacyPass(origin, site, { rate, required, signal });
                const second = await legacyPass(origin, undefined, { rate, required, signal });
                if (!isDeepStrictEqual(first, second)) throw new LegacyDrift('two independent 4.5 reads disagreed on paths or SHA-256');
                signal?.throwIfAborted();
                return first;
            }, signal);
        } catch (error) {
            signal?.throwIfAborted();
            if (!retryable(error) || attempt === attempts) throw error;
            onRetry?.(attempt);
            await sleep(delayMs, undefined, { signal });
        }
    }
}

async function readFrozenManifest(manifestPath: string, origin: string, manifestSha256?: string) {
    origin = expectedOrigin(origin);
    if (!(await exists(manifestPath))?.isFile()) throw new Error('missing exact frozen 4.5 manifest.json');
    const bytes = await readFile(manifestPath);
    if (manifestSha256 !== undefined && createHash('sha256').update(bytes).digest('hex') !== manifestSha256) {
        throw new Error('frozen 4.5 manifest no longer matches this run’s captured digest');
    }
    const value = json(bytes, 'manifest.json');
    if (!object(value) || value.format !== FROZEN_45_FORMAT || value.origin !== origin || !Array.isArray(value.files) || value.files.length < roots.length || value.files.length > MAX_FILES + roots.length) {
        throw new Error('invalid frozen 4.5 manifest or origin');
    }
    for (const file of value.files as unknown[]) if (!object(file) || typeof file.path !== 'string'
        || typeof file.bytes !== 'number' || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > MAX_ASSET_BYTES
        || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('invalid frozen 4.5 file receipt');
    const manifest = value as unknown as Frozen45;
    const paths = names(manifest.files);
    const ordered = exactUnique(paths);
    if (!isDeepStrictEqual(paths, ordered)) throw new Error('frozen 4.5 manifest is unordered');
    return { manifest, bytes, ordered };
}

export async function verifyFrozen45(directory: string, origin: string, manifestSha256?: string) {
    directory = resolve(directory);
    if (!(await exists(directory))?.isDirectory() || await realpath(directory) !== directory) {
        throw new Error('missing, partial or aliased frozen 4.5 directory');
    }
    const manifestPath = join(directory, 'manifest.json'), site = join(directory, 'site');
    const { manifest, ordered } = await readFrozenManifest(manifestPath, origin, manifestSha256);
    if (!isDeepStrictEqual(await exactTree(site), ordered)) {
        throw new Error('the frozen 4.5 site is partial or has unlisted files');
    }
    await verifyStoredFiles(site, manifest);
    const legacy = legacyPaths(json(await readFile(disk(site, roots[0])), roots[0]), json(await readFile(disk(site, roots[1])), roots[1]));
    if (!isDeepStrictEqual([...roots, ...legacy.all].sort(), ordered)) throw new Error('frozen files differ from the legacy release inventory');
    if (legacy.size !== undefined && manifest.files.filter(file => !roots.some(path => path === file.path)).reduce((sum, file) => sum + file.bytes, 0) !== legacy.size) {
        throw new Error('the frozen 4.5 byte total does not match the release');
    }
    await checkReferences(site, legacy, origin);
    return { manifest, site };
}

// Production reads are paced instead of launching thousands of concurrent requests.
function pace(perSecond = 24) {
    let next = 0;
    return async (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const now = performance.now(), start = Math.max(now, next);
        next = start + 1000 / perSecond;
        if (start > now) await sleep(Math.ceil(start - now), undefined, { signal });
    };
}

export async function verifyStoredFiles(folder: string, manifest: Frozen45) {
    await bounded(manifest.files, async expected => {
        const path = disk(folder, expected.path), info = await lstat(path);
        if (!info.isFile() || info.size !== expected.bytes || !matches(await fileDigest(expected.path, createReadStream(path)), expected)) {
            throw new Error(`frozen 4.5 bytes changed: ${expected.path}`);
        }
    });
}

export async function appendFrozen45(stage: string, frozen: Awaited<ReturnType<typeof verifyFrozen45>>) {
    const newFiles = await exactTree(stage);
    const existing = new Set(newFiles.map(collidesAs));
    for (const path of names(frozen.manifest.files)) {
        if (existing.has(collidesAs(path))) throw new Error(`frozen 4.5 and v5 paths overlap: ${path}`);
    }
    await bounded(frozen.manifest.files, async ({ path }) => {
        const source = disk(frozen.site, path), next = disk(stage, path);
        if (!(await lstat(source)).isFile() || await realpath(source) !== source) throw new Error(`frozen source is an alias: ${path}`);
        await mkdir(dirname(next), { recursive: true });
        await copyFile(source, next, constants.COPYFILE_EXCL);
    });
    const wanted = [...newFiles, ...names(frozen.manifest.files)].sort();
    if (!isDeepStrictEqual(await exactTree(stage), wanted)) throw new Error('full deploy staging file set changed');
    await verifyStoredFiles(stage, frozen.manifest);
}

/** Offline audit helper; production uses the manifest from the same run. */
export async function checkFrozen45Locators(file: string, origin: string, sha256?: string) {
    const { manifest } = await readFrozenManifest(file, origin, sha256);
    await verifyLiveLegacyEntries(manifest);
}

export async function verifyPublishedFrozen45(manifest: Frozen45) {
    const wait = pace();
    await bounded(manifest.files, async (expected, signal) => {
        for (let attempt = 1; ; attempt++) {
            await wait(signal);
            try {
                if (!matches(await download(manifest.origin, expected.path, signal), expected)) {
                    throw new Error(`live frozen 4.5 bytes changed: ${expected.path}`);
                }
                return;
            } catch (error) {
                signal.throwIfAborted();
                if (!retryable(error)) throw error;
                if (attempt === 3) throw new Error(`could not read live frozen 4.5 asset: ${expected.path}`, { cause: error });
                await sleep(1000 * attempt, undefined, { signal });
            }
        }
    });
}

/** Replace neither a concurrently updated release nor a stale pointer. */
export async function verifyLiveLegacyEntries(anchors: LegacyAnchors, signal?: AbortSignal) {
    const receipts = new Map(anchors.files.map(file => [file.path, file]));
    for (const path of roots) {
        const expected = receipts.get(path);
        if (!expected || !matches(receipt(path, await readIdentityBody(anchors.origin, path, signal)), expected)) {
            throw new LegacyDrift('live legacy locator no longer matches the captured snapshot: ' + path);
        }
    }
}
