// A production build consumes a reviewed release receipt; it never selects "latest".
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const names = { engine: 'engine.tar.gz', world: 'world.pack', places: 'places.json' };
const limits = { engine: 128_000_000, world: 24_999_999, places: 24_999_999 };
const digest = /^[a-f0-9]{64}$/;
const gitRelease = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/releases\/download\/[A-Za-z0-9._-]+\/([A-Za-z0-9._-]+)$/;

function parseAssetUrl(raw, kind) {
    if (typeof raw !== 'string') throw new Error('World asset URL is missing');
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search || url.href !== raw)
        throw new Error('World asset must name a stable HTTPS release file');
    const release = gitRelease.exec(url.pathname);
    if (kind === 'engine' && url.hostname === 'github.com' && release?.[1] === 'hicancan' &&
        release[2] === 'luanti-wasm' && /^luanti-wasm-www-v[0-9][A-Za-z0-9._-]*\.tar\.gz$/.test(release[3])) return url;
    if (kind !== 'engine') {
        if (url.hostname === 'github.com' && release?.[1] === 'hicancan' && release[2] === 'njupt-map' && release[3] === names[kind]) return url;
        if (url.hostname === 'data.studev.cn' && /^\/world\/[a-zA-Z0-9._-]+\//.test(url.pathname) && url.pathname.endsWith('/' + names[kind])) return url;
    }
    throw new Error('World asset is outside the approved release locations');
}

export function parseWorldReceipt(receipt) {
    if (receipt?.schema !== 1) throw new Error('Invalid world release receipt');
    const assets = Object.fromEntries(Object.keys(names).map(kind => {
        const item = receipt[kind];
        if (typeof item?.sha256 !== 'string' || !digest.test(item.sha256)) throw new Error('World asset requires its published SHA-256');
        return [kind, { url: parseAssetUrl(item.url, kind), sha256: item.sha256 }];
    }));
    const directory = asset => new URL('./', asset.url).href;
    if (directory(assets.world) !== directory(assets.places)) throw new Error('World pack and places must be from the same release');
    return assets;
}

async function assetResponse(input) {
    let next = input;
    for (let i = 0; i <= 4; ++i) {
        const response = await fetch(next, { redirect: 'manual', signal: AbortSignal.timeout(180_000) });
        if (response.ok && response.body) return response;
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (response.status < 300 || response.status >= 400 || !location)
            throw new Error(`World asset download failed (HTTP ${response.status})`);
        next = new URL(location, next);
        if (next.protocol !== 'https:' || next.username || next.password || next.port ||
            (input.hostname === 'github.com' ? !['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(next.hostname) : next.hostname !== input.hostname))
            throw new Error('World asset redirected outside the approved release host');
        if (next.hostname === input.hostname && next.pathname !== input.pathname)
            throw new Error('World asset redirected to a different release path');
    }
    throw new Error('Too many world asset redirects');
}

async function download(kind, source, target) {
    const response = await assetResponse(source.url);
    const hash = createHash('sha256');
    let bytes = 0;
    await pipeline(response.body, new Transform({
        transform(chunk, _, next) {
            bytes += chunk.length;
            if (bytes > limits[kind]) { next(new Error(`World ${kind} asset exceeds its size limit`)); return; }
            hash.update(chunk); next(null, chunk);
        },
    }), createWriteStream(target, { flags: 'wx' }));
    if (!bytes || hash.digest('hex') !== source.sha256) throw new Error(`World ${kind} checksum mismatch`);
}

async function main() {
    const locked = await readFile('world.release.json', 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
    });
    if (locked === null) {
        if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REF === 'refs/heads/main')
            throw new Error('World production builds require reviewed world.release.json');
        return; // local previews may use an explicitly staged diagnostic package
    }
    const assets = parseWorldReceipt(JSON.parse(locked));
    const temp = await mkdtemp(join(tmpdir(), 'studev-world-'));
    try {
        const paths = Object.fromEntries(Object.entries(names).map(([key,name]) => [key,join(temp,name)]));
        const downloads = await Promise.allSettled(Object.keys(names).map(kind => download(kind, assets[kind], paths[kind])));
        const failed = downloads.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
        const stage = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [
            'scripts/world/stage.py', '--archive', paths.engine, '--archive-sha256', assets.engine.sha256,
            '--world', paths.world, '--world-sha256', assets.world.sha256,
            '--places', paths.places, '--places-sha256', assets.places.sha256,
        ], { stdio: 'inherit' });
        if (stage.error) throw stage.error;
        if (stage.status !== 0) throw new Error('World release staging failed');
    } finally { await rm(temp, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
