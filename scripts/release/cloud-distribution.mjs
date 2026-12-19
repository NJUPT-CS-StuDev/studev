// Cloud release admission. GitHub assets are inputs, never executable programs.
import { createHash } from 'node:crypto';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import product from '../../product.json' with { type: 'json' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const safeVersion = /^[0-9]+\.[0-9]+\.[0-9]+$/;
export function distributionNames(p) {
    if (!safeVersion.test(p.version) || !/^[a-zA-Z0-9.]+$/.test(p.windows.packageId)) throw new Error('invalid product identity');
    const cli = Object.keys(p.cli.archives).map(s => {
        if (!/^(linux-(arm64|x64)|macos-(arm64|x64))\.tar\.gz$|^windows-x64\.zip$/.test(s)) throw new Error('invalid CLI platform');
        return 'studev-' + p.version + '-cli-' + s;
    });
    if (cli.length !== 5) throw new Error('five official CLI archives required');
    const apk = 'studev-' + p.version + '.apk', zip = 'studev-' + p.version + '-windows.zip';
    const full = p.windows.packageId + '-' + p.version + '-full.nupkg', feed = 'releases.win.json';
    return { apk, zip, full, feed, cli, all: [apk, zip, full, feed, ...cli] };
}
export function checkManifest(p, bytes, expected) {
    if (!/^[a-f0-9]{64}$/.test(expected || '') || hash(bytes) !== expected) throw new Error('checksum manifest differs from the sealed cloud receipt');
    const exact = new Set(distributionNames(p).all), hashes = new Map();
    for (const row of bytes.toString('ascii').trimEnd().split(/\r?\n/)) {
        const m = /^([a-f0-9]{64})  ([A-Za-z0-9.-]+)$/.exec(row);
        if (!m || !exact.has(m[2]) || hashes.has(m[2])) throw new Error('unexpected or duplicate checksum entry');
        hashes.set(m[2], m[1]);
    }
    if (hashes.size !== exact.size) throw new Error('missing signed release file');
    return hashes;
}
export function checkRelease(p, release, revision, hashes, manifestHash) {
    if (!/^[0-9a-f]{40}$/.test(revision) || release.tagName !== 'v' + p.version || release.isPrerelease ||
        release.targetCommitish !== revision || !Array.isArray(release.assets)) throw new Error('wrong GitHub release identity');
    const expected = new Map([...hashes, ['SHA256SUMS', manifestHash]]);
    for (const a of release.assets) {
        if (a.state !== 'uploaded' || !expected.has(a.name) || a.digest !== 'sha256:' + expected.get(a.name)) throw new Error('unrecognised or changed GitHub release asset');
        expected.delete(a.name);
    }
    if (expected.size) throw new Error('incomplete GitHub release');
}
export function checkedFeed(p, feed, fullDigest, fullBytes) {
    const names = distributionNames(p), a = feed?.Assets;
    if (!Array.isArray(a) || a.length !== 1 || a[0].PackageId !== p.windows.packageId || a[0].Version !== p.version ||
        a[0].Type !== 'Full' || a[0].FileName !== names.full || a[0].SHA256?.toLowerCase() !== fullDigest || a[0].Size !== fullBytes)
        throw new Error('Windows feed does not identify the verified full package');
}
export function admitStore(p, env) {
    if (env.R2_DOWNLOAD_BUCKET !== 'studev-download' || !env.R2_DOWNLOAD_ACCESS_KEY || !env.R2_DOWNLOAD_SECRET_KEY ||
        !/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(env.R2_DOWNLOAD_ENDPOINT || '')) throw new Error('configure the dedicated studev-download environment; runtime storage credentials must not be used');
}
export function notDowngrade(p, live, newDigest) {
    if (!Array.isArray(live?.Assets) || !live.Assets.length) throw new Error('current Windows feed is unavailable');
    const compare = v => v.split('.').map(Number);
    for (const a of live.Assets) {
        if (a.PackageId !== p.windows.packageId || !safeVersion.test(a.Version)) throw new Error('unexpected current Windows feed');
        const n = compare(p.version), o = compare(a.Version), first = n.findIndex((v, i) => v !== o[i]);
        if (first >= 0 && n[first] < o[first]) throw new Error('refusing to downgrade the Windows feed');
        if (first === -1 && a.Type === 'Full' && a.SHA256?.toLowerCase() !== newDigest) throw new Error('cannot replace a different full package at the same version');
    }
}
async function cliCopies(dir, found = new Map()) {
    for (const ent of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, ent.name);
        if (ent.isDirectory()) await cliCopies(path, found);
        else if (ent.isFile()) {
            if (found.has(ent.name)) throw new Error('duplicate CI artifact');
            found.set(ent.name, path);
        } else throw new Error('unrecognised CI artifact entry');
    }
    return found;
}
export async function verifyDownloads(p, dir, ciDir, metadata, revision, digest) {
    const names = distributionNames(p), hashes = checkManifest(p, await readFile(join(dir, 'SHA256SUMS')), digest);
    checkRelease(p, metadata, revision, hashes, digest);
    const actual = await readdir(dir);
    if (actual.length !== 1 + hashes.size || !actual.every(s => s === 'SHA256SUMS' || hashes.has(s))) throw new Error('unexpected local release asset inventory');
    for (const [n, sha] of hashes) {
        const file = join(dir, n);
        if (!(await lstat(file)).isFile() || hash(await readFile(file)) !== sha) throw new Error('release file failed byte verification: ' + n);
    }
    const ci = await cliCopies(ciDir);
    for (const n of names.cli) if (!ci.has(n) || hash(await readFile(ci.get(n))) !== hashes.get(n)) throw new Error('CLI differs from the exact successful Actions build');
    checkedFeed(p, JSON.parse(await readFile(join(dir, names.feed))), hashes.get(names.full), (await lstat(join(dir, names.full))).size);
    return { names, hashes };
}
async function publicJson(url) {
    const r = await fetch(url, {headers: {'Cache-Control':'no-cache'}, signal: AbortSignal.timeout(35_000)});
    if (!r.ok) throw new Error('public release dependency is not available (HTTP ' + r.status + ')');
    return r.json();
}
export async function checkLive(p, digest, read = publicJson) {
    const entry = p.campusOrigin + '/campus-release-v5.json', app = await read(p.origin + '/app-release.json');
    if (app.android?.applicationId !== p.android.applicationId || app.android?.versionName !== p.version ||
        app.android?.versionCode !== p.android.versionCode || app.campus_entry !== entry) throw new Error('the new website is not public');
    const campus = await read(entry);
    if (!/^v5-r[0-9]+$/.test(campus.version) || campus.formats?.wayfind !== 'wayfind-graph/2' || campus.formats?.twin !== 'njupt-twin/2' ||
        campus.formats?.search !== 'wasm-search-bundle-v6') throw new Error('campus data formats are not ready');
    for (const path of [campus.base + '/rooms/index.json', campus.knowledge_base + '/knowledge.json']) {
        const url = new URL(path, entry); if (url.origin !== p.campusOrigin || !await read(url.href)) throw new Error('public campus resource failed');
    }
    notDowngrade(p, await read(p.downloadOrigin + '/windows/releases.win.json'), digest);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [mode, dir, ciDir, meta] = process.argv.slice(2);
    if (mode === 'store') { admitStore(product, process.env); }
    else if (mode === 'verify' || mode === 'feed') {
        const {names, hashes} = await verifyDownloads(product, dir, ciDir, JSON.parse(await readFile(meta)), process.env.RELEASE_REVISION, process.env.MANIFEST_SHA256);
        if (mode === 'feed') await checkLive(product, hashes.get(names.full));
        console.log('Verified signed manifest, exact GitHub release and all five official CLI builds.');
    } else throw new Error('unrecognised distribution operation');
}
