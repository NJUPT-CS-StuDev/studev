import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
    isAssetReceipt, TWIN_CAMPUS_PATH, TWIN_FILES, TWIN_FORMAT, resourceAt, twinAssetPath,
    type AssetReceipt, type TwinRelease,
} from '../../src/campus/world/release.ts';

export const TWIN_ARCHIVE_BASE = `space/${TWIN_CAMPUS_PATH}`;
const roles = ['manifest', 'pack'] as const;
type Role = typeof roles[number];
const archivePath = (role: Role) => `${TWIN_ARCHIVE_BASE}/${TWIN_FILES[role]}`;
export const isTwinArchivePath = (path: string) => roles.some(role => path === archivePath(role));

const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

export const assetReceipt = (data: Uint8Array): AssetReceipt => ({
    bytes: data.byteLength, sha256: createHash('sha256').update(data).digest('hex'),
});

export function matchesReceipt(data: Uint8Array, expected: AssetReceipt): boolean {
    return data.byteLength === expected.bytes && assetReceipt(data).sha256 === expected.sha256;
}

const MAX_SECTION = 32 * 1024 * 1024;

/** Check all wire ranges. At the archive boundary also decode each exact raw
 * stream and check its decoded table lengths before staging any files. */
export function validateTwinPack(manifest: Buffer, pack: Buffer, decode = false): void {
    const value: unknown = JSON.parse(manifest.toString('utf8'));
    if (!object(value) || value.format !== TWIN_FORMAT || value.pack !== TWIN_FILES.pack || !Array.isArray(value.chunks)) {
        throw new Error(`expected a ${TWIN_FORMAT} twin manifest with ${TWIN_FILES.pack}`);
    }
    let end = 0;
    for (const section of [value.eager, value.palette, ...value.chunks] as unknown[]) {
        if (!object(section)) throw new Error('twin pack requires eager, palette and chunk ranges');
        const { offset, length, raw_length: raw } = section;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset !== end
            || typeof length !== 'number' || !Number.isSafeInteger(length) || length < 2 || length > MAX_SECTION
            || typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 32 || raw > MAX_SECTION
            || length > pack.length - end) {
            throw new Error('twin pack ranges must be contiguous, bounded and in order');
        }
        end += length;
        if (decode) {
            let data: Buffer;
            try {
                const result = inflateRawSync(pack.subarray(offset, end), { info: true, maxOutputLength: raw }) as unknown as {
                    buffer: Buffer; engine: { bytesWritten: number };
                };
                if (result.engine.bytesWritten !== length || result.buffer.length !== raw) throw new Error('not one exact stream');
                data = result.buffer;
            } catch (error) {
                throw new Error(`invalid raw DEFLATE twin section at ${offset}`, { cause: error });
            }
            if (data.toString('ascii', 0, 4) !== 'NJTS'
                || 32 + 24 * data.readUInt32LE(4) + 32 * data.readUInt32LE(8) + 16 * data.readUInt32LE(12) + 4 * data.readUInt32LE(16) !== raw) {
                throw new Error(`invalid NJTS section at ${offset}`);
            }
        }
    }
    if (end !== pack.length) throw new Error('twin pack does not exactly match its manifest ranges');
}

export interface TwinSource {
    manifest: { data: Buffer; receipt: AssetReceipt };
    pack: { data: Buffer; receipt: AssetReceipt };
}

/** Never guess assets for an older archive. A declared pair is checked at
 * its exact archive directory, not at a same-named legacy artifact. */
export async function readTwinArchive(
    base: string, formats: unknown, declaration: unknown, artifacts: Record<string, unknown>,
): Promise<TwinSource | undefined> {
    if (formats !== undefined && !object(formats)) throw new Error('invalid map release formats');
    const format = formats?.twin;
    if (format === undefined && declaration === undefined && !roles.some(role => Object.hasOwn(artifacts ?? {}, archivePath(role)))) return;
    if (format !== TWIN_FORMAT || !object(declaration) || declaration.base !== TWIN_ARCHIVE_BASE) {
        throw new Error(`expected an explicit ${TWIN_FORMAT} release at ${TWIN_ARCHIVE_BASE}`);
    }
    const read = async (role: Role) => {
        const path = archivePath(role), source = join(base, path), receipt = artifacts?.[path];
        if (!isAssetReceipt(receipt)) throw new Error(`missing or invalid twin asset receipt: ${path}`);
        const entry = await lstat(source).catch(error => {
            if (error?.code !== 'ENOENT') throw error;
            throw new Error(`map release is missing exact twin asset: ${path}`, { cause: error });
        });
        if (!entry.isFile() || entry.size !== receipt.bytes) throw new Error(`twin asset size or file type mismatch: ${path}`);
        const data = await readFile(source);
        if (!matchesReceipt(data, receipt)) throw new Error(`twin asset checksum mismatch: ${path}`);
        return { data, receipt: { bytes: receipt.bytes, sha256: receipt.sha256 } };
    };
    const [manifest, pack] = await Promise.all([read('manifest'), read('pack')]);
    validateTwinPack(manifest.data, pack.data, true);
    return { manifest, pack };
}

export async function stageTwin(space: string, twin: TwinSource): Promise<void> {
    const target = join(space, TWIN_CAMPUS_PATH);
    await mkdir(target, { recursive: true });
    await Promise.all(roles.map(role => writeFile(join(target, TWIN_FILES[role]), twin[role].data)));
}

export function twinRelease(mapBase: string, twin: TwinSource): TwinRelease {
    return {
        manifest: { url: twinAssetPath(mapBase, 'manifest'), ...twin.manifest.receipt },
        pack: { url: twinAssetPath(mapBase, 'pack'), ...twin.pack.receipt },
    };
}

/** A locally stored immutable pair is still checked before packaging or
 * advertising it. The release already pins bytes, so no second inflation. */
export async function verifyVersionedTwin(publicRoot: string, twin: TwinRelease): Promise<void> {
    const read = async (role: Role) => {
        const receipt = twin[role];
        const data = await readFile(join(publicRoot, receipt.url));
        if (!matchesReceipt(data, receipt)) throw new Error(`twin asset checksum mismatch: ${receipt.url}`);
        return data;
    };
    const [manifest, pack] = await Promise.all([read('manifest'), read('pack')]);
    validateTwinPack(manifest, pack);
}

/** Release verification uses real HTTP Range requests, not a HEAD guess.
 * Read the eager section and a seek to the last section from the host, then
 * compare them to the exact local bytes that were packaged. */
export async function verifyPublishedTwin(entry: string, publicRoot: string, twin: TwinRelease): Promise<void> {
    const [manifest, pack] = await Promise.all([
        fetch(resourceAt(twin.manifest.url, entry), { signal: AbortSignal.timeout(30_000) }),
        readFile(join(publicRoot, twin.pack.url)),
    ]);
    if (manifest.status !== 200) {
        await manifest.body?.cancel();
        throw new Error(`published twin manifest is unavailable (${manifest.status})`);
    }
    const data = Buffer.from(await manifest.arrayBuffer());
    if (!matchesReceipt(data, twin.manifest) || !matchesReceipt(pack, twin.pack)) throw new Error('twin publication checksum mismatch');
    validateTwinPack(data, pack);
    const layout = JSON.parse(data.toString('utf8')) as {
        eager: { offset: number; length: number };
        palette: { offset: number; length: number };
        chunks: { offset: number; length: number }[];
    };
    for (const { offset, length } of [layout.eager, layout.chunks.at(-1) ?? layout.palette]) {
        const last = offset + length - 1;
        const response = await fetch(resourceAt(twin.pack.url, entry), {
            headers: { Range: `bytes=${offset}-${last}` }, signal: AbortSignal.timeout(30_000),
        });
        const exposed = response.headers.get('Access-Control-Expose-Headers')?.toLowerCase().split(',').map(s => s.trim()) ?? [];
        if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${offset}-${last}/${pack.length}`
            || response.headers.get('Content-Length') !== String(length) || response.headers.has('Content-Encoding')
            || response.headers.get('Content-Type')?.split(';')[0] !== 'application/octet-stream'
            || response.headers.get('Access-Control-Allow-Origin') !== '*' || !exposed.includes('content-range')) {
            await response.body?.cancel();
            throw new Error(`published twin pack has invalid identity Range headers for bytes ${offset}-${last}`);
        }
        if (!Buffer.from(await response.arrayBuffer()).equals(pack.subarray(offset, last + 1))) {
            throw new Error(`published twin pack Range bytes differ at ${offset}`);
        }
    }
}
