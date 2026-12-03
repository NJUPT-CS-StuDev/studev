// v5-only staging is additive. The production publisher separately proves
// and combines the frozen 4.5 tree before replacing the data project's files.
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
    CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, LEGACY_CAMPUS_POINTER_PATH, LEGACY_CAMPUS_RELEASE_PATH, campusPointer, validV5Release, type CampusRelease,
} from '../../src/campus/world/release.ts';
import { verifyVersionedTwin } from './twin.ts';
import { verifyGraphFiles } from './space-contract.ts';
import { v5Inventory } from './channel-v5.ts';

export function v5SiteHeaders(snapshot: CampusRelease) {
    if (!validV5Release(snapshot)) throw new Error('invalid v5 headers input');
    const headers = commonSiteHeaders;
    return { headers: [
        ...['data', 'space', 'knowledge', 'search', 'texts'].map(component => ({
            source: `/${component}/v5-*`, headers: [
                ...headers, { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
            ],
        })),
        ...[CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH].map(source => ({
            source, headers: [...headers, { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
        })),
        { source: snapshot.twin.pack.url, headers: [
            ...headers, { key: 'Content-Type', value: 'application/octet-stream' },
            { key: 'Cache-Control', value: 'public, max-age=31536000, immutable, no-transform' },
        ] },
    ] };
}

const commonSiteHeaders = [
    { key: 'Access-Control-Allow-Origin', value: '*' },
    { key: 'Access-Control-Allow-Methods', value: 'GET, HEAD, OPTIONS' },
    { key: 'Access-Control-Allow-Headers', value: 'Range' },
    { key: 'Access-Control-Expose-Headers', value: 'Accept-Ranges, Content-Length, Content-Range' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
];

/** Retain the old data project's global CORS/cache policy and locator overrides. */
export function fullSiteHeaders(snapshot: CampusRelease) {
    return { headers: [
        { source: '/*', headers: [...commonSiteHeaders, { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
        ...[LEGACY_CAMPUS_RELEASE_PATH, LEGACY_CAMPUS_POINTER_PATH].map(source => ({
            source, headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
        })),
        ...v5SiteHeaders(snapshot).headers,
    ] };
}

const info = async (path: string) => lstat(path).catch(error => {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
});

async function exactDirectory(root: string, dir: string) {
    const parts = dir.slice(root.length + 1).split(/[\\/]/).filter(Boolean);
    let current = root;
    for (const part of parts) {
        current = join(current, part);
        await mkdir(current, { recursive: false }).catch(error => { if (error?.code !== 'EEXIST') throw error; });
        if (!(await lstat(current)).isDirectory()) throw new Error(`staging path is not a directory: ${current}`);
    }
    if (await realpath(dir) !== dir) throw new Error(`staging directory is an alias: ${dir}`);
}

/** Stage only the two v5 entries and inventoried v5 assets. No legacy entry,
 * project configuration, or arbitrary sibling file is copied or rewritten. */
export async function prepareSite(destination: string, release?: CampusRelease, root = process.cwd()) {
    const snapshot = release ?? await (await import('../../src/pwa/release.ts')).offlineRelease();
    const paths = v5Inventory(snapshot);
    const publicRoot = resolve(await realpath(root), 'public');
    if (!(await lstat(publicRoot)).isDirectory()) throw new Error('the v5 public source is not a regular directory');
    await mkdir(resolve(destination), { recursive: true });
    const out = await realpath(resolve(destination));
    const entries = [CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH].map(path => join(out, path.slice(1)));
    for (const entry of entries) {
        const before = await info(entry);
        if (before && !before.isFile()) throw new Error(`invalid v5 entry target: ${entry}`);
    }
    // Preflight all collisions before writing either entry. Identical assets
    // are reused without opening the destination for writing.
    const pending: { source: string; target: string }[] = [];
    for (const path of paths) {
        const source = join(publicRoot, path.slice(1)), target = join(out, path.slice(1));
        const sourceFile = await lstat(source);
        if (!sourceFile.isFile() || await realpath(source) !== source) throw new Error(`invalid v5 resource file: ${path}`);
        await exactDirectory(out, dirname(target));
        const before = await info(target);
        if (!before) pending.push({ source, target });
        else if (!before.isFile() || before.size !== sourceFile.size
            || !(await readFile(source)).equals(await readFile(target))) {
            throw new Error(`v5 immutable resource already has different bytes: ${path}`);
        }
    }
    await verifyVersionedTwin(publicRoot, snapshot.twin);
    await verifyGraphFiles(publicRoot, snapshot);
    for (const { source, target } of pending) await copyFile(source, target, constants.COPYFILE_EXCL);
    for (const [entry, value] of [[entries[0]!, snapshot], [entries[1]!, campusPointer(snapshot)]] as const) {
        const stage = entry + `.pending-${process.pid}`;
        try {
            await writeFile(stage, JSON.stringify(value), { flag: 'wx' });
            await rename(stage, entry);
        } finally { await rm(stage, { force: true }); }
    }
    return snapshot;
}

export async function directoryBytes(folder: string): Promise<number> {
    let bytes = 0;
    for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        bytes += entry.isDirectory() ? await directoryBytes(path) : (await stat(path)).size;
    }
    return bytes;
}
