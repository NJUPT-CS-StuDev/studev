import { deflateRawSync } from 'node:zlib';
import { FORMATS } from '../../src/campus/world/formats.ts';
import { TWIN_FORMAT, v5MapFiles, type CampusRelease } from '../../src/campus/world/release.ts';
import { TWIN_ARCHIVE_BASE, assetReceipt, twinRelease } from './twin.ts';

export function twinFixture() {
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

export const graphV5 = JSON.stringify({ format: 'wayfind-graph/2', nodes: [], edges: [], shapes: [], names: [], flags: { walk: 1, bike: 2, steps: 4, connector: 8 }, targets: {}, room_targets: [] });

export function v5Fixture(id = 'bundle') {
    const pair = twinFixture(), map_base = `/space/v5-map-${id}`;
    const twin = twinRelease(map_base, pair.assets), version = `v5-${id}`;
    const base = `/data/${version}`;
    const snapshot = {
        version, base, built_at: '2026-11-17T12:00:00Z',
        teaching: 'fall', exams: null, labs: null, rooms: 'fall',
        map_version: 'map-v1.2.3', data_version: 'd1', knowledge_version: 'k1', map_base,
        knowledge_base: '/knowledge/v5-k1', search_base: '/search/v5-s1', texts_base: '/texts/v5-s1',
        formats: FORMATS, twin, core: v5MapFiles(map_base), all: [] as string[],
    } satisfies CampusRelease;
    const files: Readonly<Record<string, Buffer | string>> = {
        [snapshot.knowledge_base + '/index.json']: '{}',
        [base + '/rooms/index.json']: '{}',
        ...Object.fromEntries(snapshot.core.map(path => [path, path.endsWith('/network.json') ? graphV5 : '{}'])),
        [twin.manifest.url]: pair.manifest, [twin.pack.url]: pair.pack,
        [snapshot.search_base + '/index.json']: '{}',
        [snapshot.texts_base + '/00.json']: '{}',
    };
    snapshot.all = Object.keys(files);
    return { pair, snapshot, files };
}

/** The same tiny Twin payload may be addressed by any one fixture's map version. */
const twin = twinFixture();
export const fixtureBytes = (path: string) => path.endsWith('/twin/twin.pack') ? twin.pack
    : path.endsWith('/twin/manifest.json') ? twin.manifest
    : path.endsWith('/network.json') ? graphV5
    : '{}';
