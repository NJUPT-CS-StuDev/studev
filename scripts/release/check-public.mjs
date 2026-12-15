import { appendFile, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const archiveSignature = [0x50, 0x4b, 3, 4];

/** Check the actual public object, with an ordinary URL and a small byte range. */
export async function verifyArchive(url, size, fetchArchive = fetch) {
    const signature = new URL(url).pathname.endsWith('.exe') ? [0x4d, 0x5a] : archiveSignature;
    const response = await fetchArchive(url, { headers: { Range: 'bytes=0-3' }, signal: AbortSignal.timeout(15_000) });
    const reader = response.body?.getReader();
    try {
        const length = response.status === 206
            ? response.headers.get('content-range')?.match(/^bytes 0-3\/(\d+)$/)?.[1]
            : response.status === 200 ? response.headers.get('content-length') : undefined;
        if (Number(length) !== size || !reader) throw new Error(`${url}: expected ${size} public bytes, got HTTP ${response.status}`);
        const prefix = [];
        while (prefix.length < signature.length) {
            const { value, done } = await reader.read();
            if (done) break;
            prefix.push(...value.subarray(0, signature.length - prefix.length));
        }
        if (!signature.every((byte, index) => byte === prefix[index])) {
            throw new Error(`${url}: the download is not an archive`);
        }
    } finally { await reader?.cancel().catch(() => {}); }
}

/** First publication verifies all bytes. Routine website checks only need the archive header. */
export async function verifyCopy(url, bytes, request = fetch) {
    const response = await request(url, { headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(180_000) });
    if (response.status !== 200 || !bytes.equals(new Uint8Array(await response.arrayBuffer()))) {
        throw new Error('Public object does not match the tested package: ' + url);
    }
}

export async function waitForCopy(url, bytes) {
    return waitFor(() => verifyCopy(url, bytes));
}

export async function waitForArchive(url, size) {
    return waitFor(() => verifyArchive(url, size));
}

async function waitFor(check) {
    for (let attempt = 0; ; attempt++) {
        try { await check(); return; }
        catch (error) {
            if (attempt === 4) throw error;
            await delay(1_000 * 2 ** attempt);
        }
    }
}

export async function publicRelease(product, request = fetch, verify = waitForArchive) {
    const versionName = product.version;
    const token = process.env.GH_TOKEN;
    const response = await request(`https://api.github.com/repos/${product.repository}/releases/tags/v${versionName}`, {
        headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`GitHub release v${versionName}: HTTP ${response.status}`);
    const release = await response.json();
    if (release.draft || release.prerelease) return false;
    const apk = `studev-${versionName}.apk`;
    const windows = `studev-${versionName}-windows.zip`;
    const uploaded = new Map(release.assets.filter(file => file.state === 'uploaded' && file.size >= 4)
        .map(file => [file.name, file.size]));
    const cli = Object.keys(product.cli.archives).map(suffix => `studev-${versionName}-cli-${suffix}`);
    for (const name of [apk, windows, ...cli, 'SHA256SUMS']) {
        if (!uploaded.has(name)) throw new Error(`GitHub release v${versionName} is missing ${name}`);
    }
    await Promise.all([[apk, apk], [windows, `windows/${windows}`]].map(([name, path]) =>
        verify(new URL(path, product.downloadOrigin + '/').href, uploaded.get(name))));
    return true;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const product = JSON.parse(await readFile(new URL('../../product.json', import.meta.url), 'utf8'));
    const ready = await publicRelease(product);
    console.log(ready ? `Android, Windows and CLI downloads for v${product.version} are public`
        : `Waiting for the public v${product.version} release. The website stays on the current version.`);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `ready=${ready}\n`);
}
