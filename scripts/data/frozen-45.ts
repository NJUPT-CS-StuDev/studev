import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { LEGACY_CAMPUS_POINTER_PATH, LEGACY_CAMPUS_RELEASE_PATH, resourceAt } from '../../src/campus/world/release.ts';

export const FROZEN_45_FORMAT = 'studev-frozen-4.5/1';
export const APPROVED_FROZEN_45_SHA256 = 'eb50d892caad898440beacb7e04e1fa7dd63676c7a36c41f348ed77db2ff3b2e';
const roots = [LEGACY_CAMPUS_RELEASE_PATH, LEGACY_CAMPUS_POINTER_PATH] as const;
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
    if (!path.startsWith('/') || path.toLowerCase() === '/app-release.json' || !segments.length
        || segments.some(piece => !piece || /[\\<>:"|?*\x00-\x1f]/.test(piece) || /[ .]$/.test(piece)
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
        || !/^[A-Za-z0-9._-]+$/.test(release.version) || release.version.startsWith('v5-') || release.base !== '/data/' + release.version
        || !object(release.formats) || release.formats.models !== 'models-planes-v1'
        || !stringList(release.all) || !release.all.length || !stringList(release.core)
        || !pointerKeys.every(key => isDeepStrictEqual(release[key], pointer[key]))) {
        throw new Error('the frozen root release and pointer do not describe the same legacy 4.5 snapshot');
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
    if (release.bytes !== undefined && (typeof release.bytes !== 'number' || !Number.isSafeInteger(release.bytes) || release.bytes <= 0)) {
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

export async function bounded<T>(values: Iterable<T>, work: (item: T, signal: AbortSignal) => Promise<void>, concurrency = 6) {
    const queue = Array.from(values), abort = new AbortController();
    let cursor = 0;
    let failure: unknown;
    await Promise.allSettled(Array.from({ length: concurrency }, async () => {
        try {
            while (!abort.signal.aborted && cursor < queue.length) await work(queue[cursor++]!, abort.signal);
        } catch (error) {
            if (!abort.signal.aborted) { failure = error; abort.abort(error); }
        }
    }));
    if (abort.signal.aborted) throw failure;
}

const expectedOrigin = (origin: string) => {
    const url = new URL(origin);
    const loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (url.origin !== origin || (url.protocol !== 'https:' && !loopback)) throw new Error('expected an exact HTTPS data origin');
    return origin;
};

export async function identityResponse(origin: string, path: string, signal?: AbortSignal) {
    const url = resourceAt(path, expectedOrigin(origin));
    const timeout = AbortSignal.timeout(120_000);
    const response = await fetch(url, {
        redirect: 'manual', cache: 'no-cache', credentials: 'omit',
        headers: { 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.status !== 200 || !response.body || (response.url && response.url !== url)
        || response.headers.has('Content-Range') || ![null, 'identity'].includes(response.headers.get('Content-Encoding'))) {
        await response.body?.cancel();
        throw new Error(`expected same-origin identity HTTP 200 for ${path} (got ${response.status})`);
    }
    return response;
}

async function fileDigest(path: string, source: Readable, target?: string): Promise<FrozenFile> {
    const digest = createHash('sha256');
    let bytes = 0;
    const account = (chunk: Buffer) => { digest.update(chunk); bytes += chunk.length; };
    if (target) {
        await pipeline(source, new Transform({
            transform(chunk: Buffer, _, done) { account(chunk); done(null, chunk); },
        }), createWriteStream(target, { flags: 'wx' }));
    } else for await (const chunk of source) account(chunk);
    return { path, bytes, sha256: digest.digest('hex') };
}

async function download(origin: string, path: string, signal?: AbortSignal, into?: string) {
    // Install stream error handlers synchronously after adapting the response.
    // Another concurrent receipt can abort this fetch while opening its directory.
    if (into) await mkdir(dirname(into), { recursive: true });
    const response = await identityResponse(origin, path, signal);
    const stream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>);
    const result = await fileDigest(path, stream, into);
    const length = response.headers.get('Content-Length');
    if (length !== null && length !== String(result.bytes)) throw new Error(`frozen HTTP byte count mismatch: ${path}`);
    return result;
}

const matches = (actual: FrozenFile, expected: FrozenFile) =>
    actual.bytes === expected.bytes && actual.sha256 === expected.sha256;

/** One atomic capture per destination. The production command is owner-run. */
export async function captureFrozen45(directory: string, origin: string): Promise<Frozen45> {
    origin = expectedOrigin(origin);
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
        const files = new Map<string, FrozenFile>();
        await bounded(roots, async (path, signal) => { files.set(path, await download(origin, path, signal, disk(site, path))); });
        const legacy = legacyPaths(json(await readFile(disk(site, roots[0])), roots[0]), json(await readFile(disk(site, roots[1])), roots[1]));
        await bounded(legacy.all, async (path, signal) => { files.set(path, await download(origin, path, signal, disk(site, path))); });
        if (legacy.size !== undefined && legacy.all.reduce((sum, path) => sum + files.get(path)!.bytes, 0) !== legacy.size) {
            throw new Error('the frozen 4.5 byte total does not match the release');
        }
        await checkReferences(site, legacy, origin);
        for (const path of roots) if (!matches(await download(origin, path), files.get(path)!)) throw new Error('legacy release changed while capturing; no freeze was saved');
        const manifest: Frozen45 = { format: FROZEN_45_FORMAT, origin, files: [...files.keys()].sort().map(path => files.get(path)!) };
        await writeFile(join(pending, 'manifest.json'), JSON.stringify(manifest) + '\n', { flag: 'wx' });
        await verifyFrozen45(pending, origin);
        if (await exists(directory)) throw new Error('frozen 4.5 snapshot already exists; do not replace it');
        await rename(pending, directory);
        staged = undefined;
        return manifest;
    } finally {
        if (staged) await rm(staged, { recursive: true, force: true });
        await rm(lock, { recursive: true, force: true });
    }
}

async function readFrozenManifest(manifestPath: string, origin: string, manifestSha256?: string) {
    origin = expectedOrigin(origin);
    if (!(await exists(manifestPath))?.isFile()) throw new Error('missing exact frozen 4.5 manifest.json');
    const bytes = await readFile(manifestPath);
    if (manifestSha256 !== undefined && createHash('sha256').update(bytes).digest('hex') !== manifestSha256) {
        throw new Error('frozen 4.5 manifest does not match the approved digest');
    }
    const value = json(bytes, 'manifest.json');
    if (!object(value) || value.format !== FROZEN_45_FORMAT || value.origin !== origin || !Array.isArray(value.files)) {
        throw new Error('invalid frozen 4.5 manifest or origin');
    }
    for (const file of value.files as unknown[]) if (!object(file) || typeof file.path !== 'string'
        || typeof file.bytes !== 'number' || !Number.isSafeInteger(file.bytes) || file.bytes < 0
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

// At most 24 request starts per second, matching the verified snapshot capture.
function pace() {
    let next = 0;
    return async (signal?: AbortSignal) => {
        const now = performance.now(), start = Math.max(now, next);
        next = start + 1000 / 24;
        if (start > now) await sleep(Math.ceil(start - now), undefined, { signal });
    };
}

/** Assemble a new snapshot from the pinned public bytes on every invocation.
 * No existing capture, cached file, redirect or alternative host is used. */
export async function hydrateFrozen45(wrapper: string, origin: string, manifestFile: string, manifestSha256: string) {
    const { manifest, bytes, ordered } = await readFrozenManifest(manifestFile, origin, manifestSha256);
    const byName = new Map(manifest.files.map(file => [file.path, file]));
    const directory = await mkdtemp(join(wrapper, 'frozen-4.5-hydrated-'));
    const site = join(directory, 'site');
    const wait = pace();
    const fetchExact = async (expected: FrozenFile, signal?: AbortSignal) => {
        await wait(signal);
        if (!matches(await download(origin, expected.path, signal, disk(site, expected.path)), expected)) {
            throw new Error(`live 4.5 source differs from the approved frozen receipt: ${expected.path}`);
        }
    };
    try {
        // Do not open any of the 6,272 resource requests until both live locators
        // match the actual release from which their immutable names were frozen.
        for (const path of roots) {
            const expected = byName.get(path);
            if (!expected) throw new Error(`missing approved legacy locator: ${path}`);
            await fetchExact(expected);
        }
        const legacy = legacyPaths(json(await readFile(disk(site, roots[0])), roots[0]), json(await readFile(disk(site, roots[1])), roots[1]));
        if (!isDeepStrictEqual([...roots, ...legacy.all].sort(), ordered)) {
            throw new Error('approved frozen paths differ from the legacy release inventory');
        }
        await bounded(legacy.all, async (path, signal) => fetchExact(byName.get(path)!, signal));
        await writeFile(join(directory, 'manifest.json'), bytes, { flag: 'wx' });
        return { directory, ...await verifyFrozen45(directory, origin, manifestSha256) };
    } catch (error) {
        await rm(directory, { recursive: true, force: true });
        throw error;
    }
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

/** Read just the two live locators. A drift requires a new owner-approved freeze, never a rollback. */
export async function checkFrozen45Locators(file: string, origin: string, sha256: string) {
    const { manifest } = await readFrozenManifest(file, origin, sha256);
    await verifyLiveLegacyEntries(manifest);
}

export async function verifyPublishedFrozen45(manifest: Frozen45) {
    const wait = pace();
    await bounded(manifest.files, async (expected, signal) => {
        await wait(signal);
        if (!matches(await download(manifest.origin, expected.path, signal), expected)) {
            throw new Error(`live frozen 4.5 bytes changed: ${expected.path}`);
        }
    });
}

/** Avoid replacing a newer live legacy snapshot with the older offline copy. */
export async function verifyLiveLegacyEntries(manifest: Frozen45) {
    const receipts = new Map(manifest.files.map(file => [file.path, file]));
    for (const path of roots) {
        const receipt = receipts.get(path);
        if (!receipt || !matches(await download(manifest.origin, path), receipt)) {
            throw new Error(`live legacy locator no longer matches the frozen snapshot: ${path}`);
        }
    }
}
