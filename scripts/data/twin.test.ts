import { deflateRawSync, gzipSync } from 'node:zlib';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { FORMATS, readsFormats } from '../../src/campus/world/formats.ts';
import {
    CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, TWIN_FORMAT, campusPointer, releaseAt, validRelease, type CampusRelease,
} from '../../src/campus/world/release.ts';
import { locateMap } from './digest';
import { pullSnapshot } from './pull';
import { prepareSite, v5SiteHeaders } from './site';
import {
    TWIN_ARCHIVE_BASE, assetReceipt, readTwinArchive, stageTwin, twinRelease, validateTwinPack, verifyPublishedTwin,
} from './twin';

const workspaces: string[] = [];
async function work() {
    const base = await mkdtemp(join(tmpdir(), 'campus-release-fixture-'));
    workspaces.push(base);
    return base;
}
afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await Promise.all(workspaces.splice(0).map(path => rm(path, { recursive: true, force: true })));
});
async function put(base: string, path: string, data: Uint8Array | string) {
    const p = join(base, path);
    await mkdir(join(p, '..'), { recursive: true });
    await writeFile(p, data);
}
function fixture() {
    const raw = Buffer.alloc(32); raw.write('NJTS');
    const wire = deflateRawSync(raw), section = { length: wire.length, raw_length: raw.length };
    const layout = {
        format: TWIN_FORMAT, pack: 'twin.pack',
        eager: { ...section, offset: 0 },
        palette: { ...section, offset: wire.length, count: 0 },
        chunks: [{ ...section, id: '0_0', offset: 2 * wire.length, bounds: [0, 0, 128, 128] }],
        labels: [{ text: '中博湖', kind: 'water', at: [118.93, 32.11, -17], tier: 2 }],
    };
    const pack = Buffer.concat([wire, wire, wire]), manifest = Buffer.from(JSON.stringify(layout));
    const assets = { manifest: { data: manifest, receipt: assetReceipt(manifest) }, pack: { data: pack, receipt: assetReceipt(pack) } };
    const artifacts = {
        [TWIN_ARCHIVE_BASE + '/manifest.json']: assets.manifest.receipt,
        [TWIN_ARCHIVE_BASE + '/twin.pack']: assets.pack.receipt,
    };
    return { wire, raw, layout, pack, manifest, assets, artifacts };
}
const rootRelease = () => ({
    version: 'bundle', base: '/data/bundle', built_at: '2026-11-17T12:00:00Z',
    teaching: 'fall', exams: null, labs: null, rooms: 'fall',
    map_version: 'map-v1.2.3', data_version: 'd1', knowledge_version: 'k1',
    map_base: '/space/map-v1.2.3__bundle', knowledge_base: '/knowledge/k1', search_base: '/search/s1', texts_base: '/texts/s1',
    formats: { search: FORMATS.search, models: FORMATS.models },
} satisfies CampusRelease);

it('reads exact declared upstream files and does not infer a twin for a legacy map', async () => {
    const base = await work(), pair = fixture();
    await stageTwin(join(base, 'space'), pair.assets);
    const entities = Buffer.from(JSON.stringify([{ id: '仙林' }, { id: '仙林/图书馆', parent: '仙林' }]));
    const layer = Buffer.from('{"type":"FeatureCollection","features":[]}');
    await put(base, 'space/仙林/entities.json', entities);
    await put(base, 'map/layers/buildings.geojson', layer);
    const root = {
        map_version: 'map-v1.2.3', crs: 'EPSG:4326',
        artifacts: { 'entities.json': assetReceipt(entities) },
        layers: { 'buildings.geojson': assetReceipt(layer) },
    };
    await put(base, 'manifest.json', JSON.stringify(root));
    vi.stubEnv('MAP_DIR', base);
    expect((await locateMap()).twin).toBeUndefined();
    const layout = { ...root, formats: { twin: TWIN_FORMAT }, twin: { base: TWIN_ARCHIVE_BASE },
        artifacts: { ...root.artifacts, ...pair.artifacts } };
    await put(base, 'manifest.json', JSON.stringify(layout));
    expect((await locateMap()).twin).toEqual(pair.assets);

    await put(base, 'manifest.json', JSON.stringify({ ...layout, twin: undefined }));
    await expect(locateMap()).rejects.toThrow('explicit');
    await put(base, 'manifest.json', JSON.stringify({ ...layout, formats: { twin: 'njupt-twin/1' } }));
    await expect(locateMap()).rejects.toThrow('explicit');
    await put(base, 'manifest.json', JSON.stringify({ ...layout, artifacts: root.artifacts }));
    await expect(locateMap()).rejects.toThrow('receipt');

    await put(base, 'manifest.json', JSON.stringify(layout));
    await rm(join(base, TWIN_ARCHIVE_BASE, 'twin.pack'));
    await put(base, 'twin.pack', pair.pack);
    await expect(locateMap()).rejects.toThrow('missing exact twin asset');
    await put(base, TWIN_ARCHIVE_BASE + '/twin.pack', Buffer.alloc(pair.pack.length));
    await expect(locateMap()).rejects.toThrow('checksum');
    await put(base, TWIN_ARCHIVE_BASE + '/twin.pack', Buffer.alloc(1));
    await expect(locateMap()).rejects.toThrow('size');
});

it('rejects gaps, inconsistent lengths and trailing, truncated or wrapped streams even with fresh hashes', async () => {
    const base = await work(), pair = fixture();
    const changed = (eager: { offset: number; raw_length: number; length: number }) =>
        Buffer.from(JSON.stringify({ ...pair.layout, eager }));
    expect(() => validateTwinPack(pair.manifest, pair.pack, true)).not.toThrow();
    for (const descriptor of [{ offset: 1 }, { raw_length: 31 }, { length: 1 }, { length: 32 * 1024 * 1024 + 1 }, { offset: 0.5 }]) {
        expect(() => validateTwinPack(changed({ ...pair.layout.eager, ...descriptor }), pair.pack, true)).toThrow('bounded');
    }
    expect(() => validateTwinPack(pair.manifest, Buffer.concat([pair.pack, Buffer.from([1])]), true)).toThrow('exactly match');
    for (const invalid of [Buffer.concat([pair.wire, pair.wire]), pair.wire.subarray(0, -1), gzipSync(pair.raw)]) {
        const manifest = Buffer.from(JSON.stringify({
            ...pair.layout, eager: { ...pair.layout.eager, length: invalid.length },
            palette: { ...pair.layout.palette, offset: invalid.length },
            chunks: [{ ...pair.layout.chunks[0], offset: invalid.length + pair.wire.length }],
        }));
        const pack = Buffer.concat([invalid, pair.wire, pair.wire]), artifacts = {
            [TWIN_ARCHIVE_BASE + '/manifest.json']: assetReceipt(manifest), [TWIN_ARCHIVE_BASE + '/twin.pack']: assetReceipt(pack),
        };
        await put(base, TWIN_ARCHIVE_BASE + '/manifest.json', manifest); await put(base, TWIN_ARCHIVE_BASE + '/twin.pack', pack);
        await expect(readTwinArchive(base, { twin: TWIN_FORMAT }, { base: TWIN_ARCHIVE_BASE }, artifacts)).rejects.toThrow('raw DEFLATE');
    }
    const raw = Buffer.from(pair.raw); raw.writeUInt32LE(9, 8);
    const bad = deflateRawSync(raw);
    expect(() => validateTwinPack(changed({ ...pair.layout.eager, length: bad.length }),
        Buffer.concat([bad, pair.wire, pair.wire]), true)).toThrow('invalid NJTS');
});

it('supports old map readers separately from twin-required readers and resolves only declared paths', () => {
    const pair = fixture(), legacy = rootRelease();
    const twin = twinRelease(legacy.map_base, pair.assets);
    const incoming = { ...legacy, twin, formats: { ...legacy.formats, twin: TWIN_FORMAT } };
    expect(validRelease(legacy)).toBe(true);
    expect(readsFormats(legacy.formats)).toBe(true);
    expect(readsFormats(legacy.formats, { requireTwin: true })).toBe(false);
    expect(validRelease(incoming)).toBe(true);
    expect(readsFormats(incoming.formats, { requireTwin: true })).toBe(true);
    expect(readsFormats({ ...incoming.formats, twin: 'njupt-twin/3' })).toBe(false);
    expect(readsFormats({ ...incoming.formats, wayfind: 'wayfind-graph/1' })).toBe(true);
    expect(readsFormats({ ...incoming.formats, wayfind: 'wayfind-graph/2' })).toBe(false);
    expect(readsFormats(legacy.formats, { wayfind: 'wayfind-graph/2' })).toBe(false);
    expect(readsFormats({ ...incoming.formats, wayfind: 'wayfind-graph/2' }, { wayfind: 'wayfind-graph/2' })).toBe(true);
    expect(readsFormats({ ...incoming.formats, wayfind: 'wayfind-graph/9' })).toBe(false);
    expect(validRelease({ ...incoming, twin: undefined })).toBe(false);
    expect(validRelease({ ...incoming, formats: legacy.formats })).toBe(false);
    expect(validRelease({ ...incoming, twin: { ...twin, pack: { ...twin.pack, url: '//other.example/twin.pack' } } })).toBe(false);
    expect(validRelease({ ...incoming, twin: { ...twin, pack: { ...twin.pack, bytes: -1 } } })).toBe(false);
    expect(validRelease({ ...incoming, twin: { ...twin, pack: { ...twin.pack, sha256: 'a'.repeat(63) } } })).toBe(false);
    expect(campusPointer(incoming).twin).toEqual(twin);
    const resolved = releaseAt(incoming, 'https://data.example/campus-pointer.json');
    expect(new URL(resolved.twin.pack.url).origin).toBe('https://data.example');
    expect(decodeURIComponent(new URL(resolved.twin.pack.url).pathname)).toBe(twin.pack.url);
});

it('stages the site and native bundle with matching bytes and proves both HTTP Range seeks', async () => {
    const base = await work(), source = join(base, 'source'), site = join(base, 'site'), app = join(base, 'app');
    const pair = fixture(), legacy = { ...rootRelease(), version: 'v5-bundle', base: '/data/v5-bundle',
        map_base: '/space/v5-map-v1.2.3__bundle', knowledge_base: '/knowledge/v5-k1',
        search_base: '/search/v5-s1', texts_base: '/texts/v5-s1' };
    const twin = twinRelease(legacy.map_base, pair.assets);
    const files = {
        [twin.manifest.url]: pair.manifest, [twin.pack.url]: pair.pack,
        [legacy.base + '/rooms/index.json']: '{}', [legacy.map_base + '/assets/models.bin']: 'legacy',
        [legacy.map_base + '/仙林/models.json']: '{}', [legacy.map_base + '/仙林/model.json']: '{}',
        [legacy.map_base + '/仙林/network.json']: '{"format":"wayfind-graph/2","nodes":[]}',
        [legacy.knowledge_base + '/index.json']: '{}', [legacy.search_base + '/index.json']: '{}',
        [legacy.texts_base + '/00.json']: '{}',
    };
    const snapshot = { ...legacy, twin, formats: { ...legacy.formats, twin: TWIN_FORMAT, wayfind: 'wayfind-graph/2' },
        all: Object.keys(files), core: [twin.manifest.url, twin.pack.url] };
    const testPolicy = { channel: 'v5', formatWait: 0 } as const;
    for (const [path, data] of Object.entries(files)) await put(join(source, 'public'), path, data);
    await put(join(source, 'public'), legacy.map_base + '/仙林/network.json', '{"format":"wayfind-graph/1"}');
    await expect(prepareSite(site, snapshot, source)).rejects.toThrow('routing graph does not match declared format');
    await put(join(source, 'public'), legacy.map_base + '/仙林/network.json', files[legacy.map_base + '/仙林/network.json']!);
    await prepareSite(site, snapshot, source);
    expect(JSON.parse(await readFile(join(site, CAMPUS_POINTER_V5_PATH), 'utf8')).twin).toEqual(twin);
    const rules = v5SiteHeaders(snapshot).headers;
    expect(rules.find((rule: { source: string }) => rule.source === twin.pack.url)?.headers)
        .toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable, no-transform' });

    const ranges: string[] = [];
    let badRange = false, encoded = false;
    const server = createServer(async (request, response) => {
        const path = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
        const bytes = await readFile(join(site, path));
        if (path === twin.pack.url && encoded) response.setHeader('Content-Encoding', 'gzip');
        if (path === twin.pack.url && request.headers.range && !badRange) {
            ranges.push(request.headers.range);
            const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range)!;
            const offset = Number(a), last = Number(b);
            response.writeHead(206, {
                'Content-Range': `bytes ${offset}-${last}/${bytes.length}`,
                'Content-Length': last - offset + 1, 'Content-Type': 'application/octet-stream',
                'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length',
            }).end(bytes.subarray(offset, last + 1));
        } else response.writeHead(200, { 'Content-Length': bytes.length }).end(bytes);
    });
    try {
        await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', () => resolve()));
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('no fixture server address');
        const entry = `http://127.0.0.1:${address.port}${CAMPUS_RELEASE_V5_PATH}`;
        await verifyPublishedTwin(entry, join(source, 'public'), twin);
        expect(ranges).toEqual([`bytes=0-${pair.wire.length - 1}`, `bytes=${2 * pair.wire.length}-${3 * pair.wire.length - 1}`]);
        await expect(pullSnapshot(entry, app, 0, { channel: 'legacy', formatWait: 0 })).rejects.toThrow('does not match requested campus channel');
        await expect(readFile(join(app, 'src/data/campus-release.json'))).rejects.toMatchObject({ code: 'ENOENT' });
        await pullSnapshot(entry, app, 0, testPolicy);
        const installed = join(app, 'public', snapshot.base, 'space/仙林/twin');
        expect(await readFile(join(installed, 'twin.pack'))).toEqual(pair.pack);
        expect(await readFile(join(installed, 'manifest.json'))).toEqual(pair.manifest);
        expect(await readFile(join(app, 'public', snapshot.base, 'space/仙林/models.json'), 'utf8')).toBe('{}');
        expect(await readFile(join(app, 'public', snapshot.base, 'space/仙林/model.json'), 'utf8')).toBe('{}');
        badRange = true;
        await expect(verifyPublishedTwin(entry, join(source, 'public'), twin)).rejects.toThrow('identity Range');
        badRange = false; encoded = true;
        await expect(verifyPublishedTwin(entry, join(source, 'public'), twin)).rejects.toThrow('identity Range');

        const previous = await readFile(join(app, 'src/data/campus-release.json'));
        await rm(join(app, 'public', twin.pack.url)); // Force a fresh download of this file.
        await expect(pullSnapshot(entry, app, 0, testPolicy)).rejects.toThrow('must not have HTTP Content-Encoding');
        expect(await readFile(join(app, 'src/data/campus-release.json'))).toEqual(previous);
        encoded = false;
        await put(site, twin.pack.url, Buffer.alloc(pair.pack.length));
        await expect(pullSnapshot(entry, app, 0, testPolicy)).rejects.toThrow('checksum mismatch');
        expect(await readFile(join(app, 'src/data/campus-release.json'))).toEqual(previous);
        await put(site, CAMPUS_RELEASE_V5_PATH, JSON.stringify({ ...snapshot, all: snapshot.all.filter(x => x !== twin.pack.url) }));
        await expect(pullSnapshot(entry, app, 0, testPolicy)).rejects.toThrow('omitted a declared asset');
    } finally {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});
