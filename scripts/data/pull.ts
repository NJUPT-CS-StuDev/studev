// An application build consumes the current public snapshot. It never chooses
// upstream versions, compiles facts or advances the data site's current pointer.
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readsV5Formats } from '../../src/campus/world/formats.ts';
import product from '../../product.json' with { type: 'json' };
import { CAMPUS_RELEASE_V5_PATH, resourceAt, validV5Release, type CampusRelease } from '../../src/campus/world/release.ts';
import { matchesReceipt, verifyVersionedTwin } from './twin.ts';
import { verifyGraphFiles } from './space-contract.ts';
import { v5Entry, v5Inventory } from './channel-v5.ts';
import { requireInstalledWayfindV5 } from './wayfind-v5.ts';

class MissingPublishedResource extends Error {}
class TemporaryPublishedResource extends Error {}

async function currentSnapshot(entry: string): Promise<CampusRelease> {
    const response = await fetch(entry, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`published campus snapshot is unavailable (${response.status})`);
    const snapshot: unknown = await response.json();
    if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('the v5 entry does not serve search, graph/2 and twin v2 data');
    v5Inventory(snapshot);
    return snapshot;
}

const components = (snapshot: CampusRelease) => JSON.stringify([snapshot.version, snapshot.base, snapshot.map_version, snapshot.data_version,
    snapshot.knowledge_version, snapshot.map_base, snapshot.knowledge_base, snapshot.search_base, snapshot.texts_base, snapshot.search_stable_base, snapshot.twin]);

async function resourceBytes(path: string, entry: string, signal: AbortSignal, identity = false): Promise<Buffer> {
    let firstFailure: unknown;
    for (let attempt = 0; ; attempt++) {
        try {
            signal.throwIfAborted();
            const resource = await fetch(resourceAt(path, entry), { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
            if (!resource.ok) {
                const message = `published resource is unavailable (${resource.status}): ${path}`;
                const failure = resource.status === 404 ? new MissingPublishedResource(message)
                    : [502, 503, 504].includes(resource.status) ? new TemporaryPublishedResource(message) : new Error(message);
                // Release an error response's connection before another request.
                try { await resource.body?.cancel(); } catch { /* Keep the original HTTP failure. */ }
                throw failure;
            }
            if (identity && resource.headers.has('Content-Encoding')) {
                try { await resource.body?.cancel(); } catch { /* Keep the original failure. */ }
                throw new Error(`published twin pack must not have HTTP Content-Encoding: ${path}`);
            }
            const content = Buffer.from(await resource.arrayBuffer());
            signal.throwIfAborted();
            return content;
        } catch (error) {
            if (signal.aborted) throw firstFailure ?? error;
            if (!(error instanceof TemporaryPublishedResource || error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))) throw error;
            firstFailure ??= error;
            if (attempt === 2) throw firstFailure;
            try { await delay(500 * 2 ** attempt, undefined, { signal }); }
            catch { throw firstFailure; }
        }
    }
}

/** Do not follow a versioned component symlink into another channel. */
async function exactDirectory(root: string, path: string) {
    const inside = relative(root, path);
    if (isAbsolute(inside) || inside === '..' || inside.startsWith('..' + sep)) throw new Error(`directory is outside v5 checkout: ${path}`);
    let at = root;
    for (const part of inside.split(sep).filter(Boolean)) {
        at = join(at, part);
        await mkdir(at).catch(error => { if (error?.code !== 'EEXIST') throw error; });
        if (!(await lstat(at)).isDirectory()) throw new Error(`v5 path is not a directory: ${at}`);
    }
}

async function localFile(file: string) {
    const info = await lstat(file).catch(error => {
        if (error?.code === 'ENOENT') return undefined;
        throw error;
    });
    if (info && !info.isFile()) throw new Error(`v5 path is not a regular file: ${file}`);
    return info;
}

async function downloadSnapshot(snapshot: CampusRelease, entry: string, publicRoot: string): Promise<number> {
    let cursor = 0, fetched = 0;
    const directories = new Map<string, Promise<void>>();
    const twinFiles = new Map(Object.values(snapshot.twin).map(asset => [asset.url, asset]));
    const controller = new AbortController();
    const settled = await Promise.allSettled(Array.from({ length: 8 }, async () => {
        try {
            while (!controller.signal.aborted && cursor < snapshot.all!.length) {
                const path = snapshot.all![cursor++]!, file = join(publicRoot, path);
                const twin = twinFiles.get(path), dir = dirname(file);
                let ready = directories.get(dir);
                if (!ready) directories.set(dir, ready = exactDirectory(publicRoot, dir));
                await ready;
                controller.signal.throwIfAborted();
                // Versioned paths are immutable. For the declared twin also verify an existing cached copy.
                if (await localFile(file) && (!twin || matchesReceipt(await readFile(file), twin))) continue;
                const content = await resourceBytes(path, entry, controller.signal, path === snapshot.twin.pack.url);
                if (twin && !matchesReceipt(content, twin)) throw new Error(`published twin asset checksum mismatch: ${path}`);
                controller.signal.throwIfAborted();
                if (path.endsWith('.json')) JSON.parse(content.toString());
                const pending = file + `.pending-${process.pid}`;
                try { await writeFile(pending, content, { flag: 'wx' }); await rename(pending, file); fetched++; }
                finally { await rm(pending, { force: true }); }
            }
        } catch (error) { controller.abort(); throw error; }
    }));
    // Aborted requests and filesystem writes must settle before another snapshot
    // can reuse the immutable cache or the same pending-file names.
    const failures = settled.filter(result => result.status === 'rejected').map(result => result.reason).filter(error => error !== controller.signal.reason);
    const failure = failures.find(error => !(error instanceof MissingPublishedResource)) ?? failures[0];
    if (failures.length) throw failure;
    return fetched;
}

export async function pullSnapshot(
    entry = process.env.STUDEV_V5_CAMPUS_ENTRY ?? new URL(CAMPUS_RELEASE_V5_PATH, product.campusOrigin).href,
    root = process.cwd(), settle = 30_000,
): Promise<CampusRelease> {
    entry = v5Entry(entry);
    await requireInstalledWayfindV5();
    await mkdir(root, { recursive: true });
    root = await realpath(root);
    const publicRoot = resolve(root, 'public');
    await exactDirectory(root, publicRoot);
    let snapshot = await currentSnapshot(entry), fetched = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
        try { fetched = await downloadSnapshot(snapshot, entry, publicRoot); break; }
        catch (error) {
            if (!(error instanceof MissingPublishedResource) || attempt === 2) throw error;
            const current = await currentSnapshot(entry);
            // The same snapshot: for a minute or two after a deployment some of its files still answer 404 on the
            // edge, then appear. A newer snapshot replaced the one being read: read that instead.
            if (components(current) === components(snapshot)) await delay(settle);
            snapshot = current;
        }
    }
    await verifyVersionedTwin(publicRoot, snapshot.twin);
    await verifyGraphFiles(publicRoot, snapshot);
    // Native packaging reads the same snapshot through its bundled directory.
    // These copies are local build inputs; public publication omits duplicates.
    const mirrors: [string, string | undefined][] = [
        ['space', snapshot.map_base], ['knowledge', snapshot.knowledge_base], ['search', snapshot.search_base],
        ['texts', snapshot.texts_base], ['search-base', snapshot.search_stable_base],
    ];
    for (const [name, base] of mirrors) {
        if (!base) continue;
        for (const resource of snapshot.all!.filter(path => path.startsWith(base + '/'))) {
            const source = join(publicRoot, resource), target = join(publicRoot, snapshot.base, name, resource.slice(base.length + 1));
            await exactDirectory(publicRoot, dirname(target));
            if (!await localFile(target)) await copyFile(source, target, constants.COPYFILE_EXCL);
            else if (!(await readFile(source)).equals(await readFile(target))) throw new Error(`v5 bundled mirror has different bytes: ${resource}`);
        }
    }
    const manifest = join(root, 'src/data/campus-release.json');
    await exactDirectory(root, dirname(manifest));
    await localFile(manifest);
    const pending = manifest + `.pending-${process.pid}`;
    try { await writeFile(pending, JSON.stringify(snapshot), { flag: 'wx' }); await rename(pending, manifest); }
    finally { await rm(pending, { force: true }); }
    console.log(`read published snapshot ${snapshot.version}; ${fetched} downloaded, ${snapshot.all!.length - fetched} already local`);
    return snapshot;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await pullSnapshot();
}
