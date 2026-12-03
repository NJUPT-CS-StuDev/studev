import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { locateKnowledge, locateMap, stageMapSpace } from './digest';
import { twinFixture } from './test-v5-fixture';
import { TWIN_FORMAT, WAYFIND_FORMAT } from '../../src/campus/world/release';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function unavailable() {
    vi.stubEnv('MAP_DIR', ''); vi.stubEnv('MAP_INPUT', ''); vi.stubEnv('KNOWLEDGE_DIR', '');
    vi.stubEnv('DATA_TOKEN', '');
    const fetch = vi.fn(async (_input: string | URL | Request) => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
}

it('reads the already resolved immutable tags without reselecting latest upstream releases', async () => {
    const fetch = unavailable();
    vi.stubEnv('MAP_VERSION', 'map-v0.9.1'); vi.stubEnv('KNOWLEDGE_VERSION', '20261116-1914');
    vi.stubEnv('MAP_REPOSITORY', 'hicancan/njupt-map'); vi.stubEnv('KNOWLEDGE_REPOSITORY', 'hicancan/njupt-knowledge');
    await expect(locateMap()).rejects.toThrow('HTTP 503');
    await expect(locateKnowledge()).rejects.toThrow('HTTP 503');
    expect(fetch.mock.calls.map(call => call[0])).toEqual([
        'https://api.github.com/repos/hicancan/njupt-map/releases/tags/map-v0.9.1',
        'https://api.github.com/repos/hicancan/njupt-knowledge/releases/tags/knowledge-20261116-1914',
    ]);
});

it('still discovers latest inputs when an interactive build does not pin tags', async () => {
    const fetch = unavailable();
    vi.stubEnv('MAP_VERSION', ''); vi.stubEnv('KNOWLEDGE_VERSION', '');
    await expect(locateMap()).rejects.toThrow('HTTP 503');
    await expect(locateKnowledge()).rejects.toThrow('HTTP 503');
    expect(fetch.mock.calls.map(call => String(call[0]).split('/releases/')[1])).toEqual(['latest', 'latest']);
});

it('rejects invalid pinned release names before sending a request', async () => {
    const fetch = unavailable();
    vi.stubEnv('MAP_VERSION', '../latest'); vi.stubEnv('KNOWLEDGE_VERSION', '2026?latest');
    await expect(locateMap()).rejects.toThrow('invalid MAP_VERSION');
    await expect(locateKnowledge()).rejects.toThrow('invalid KNOWLEDGE_VERSION');
    expect(fetch).not.toHaveBeenCalled();
});

it('keeps one source of indoor geometry, canonical identities and authored graph bytes in the v5 map', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'studev-map-test-'));
    try {
        const campus = '仙林', building = campus + '/测试', floor = building + '/-1', room = floor + '/B01';
        const source = join(directory, 'upstream'), layers = join(source, 'map/layers'), space = join(source, 'space', campus);
        const out = join(directory, 'out');
        const put = async (name: string, value: unknown) => {
            await mkdir(dirname(name), { recursive: true });
            await writeFile(name, JSON.stringify(value));
        };
        const ring = [[118.9300001, 32.11], [118.94, 32.11], [118.94, 32.12], [118.9300001, 32.11]];
        const hole = [[118.934, 32.111], [118.936, 32.111], [118.936, 32.112], [118.934, 32.111]];
        const plate = { type: 'Polygon', coordinates: [ring, hole] };
        const geometry = { type: 'Polygon', coordinates: [hole] };
        const cores = [{ kind: 'lift', geometry }];
        const entity = (id: string, kind: string, added = {}) => ({ id, kind, name: id, routing: { type: 'target', id }, ...added });
        const files = {
            'entities.json': [entity(campus, 'campus'), entity(building, 'building'), entity(floor, 'floor', { parent: building, level: -1 }),
                entity(room, 'room', { parent: floor, geometry, aliases: ['B01测试'] })],
            'network.json': { format: WAYFIND_FORMAT, nodes: [[118.932, 32.111, -1, -3, building]], edges: [], shapes: [], names: [],
                flags: { walk: 1, bike: 2, steps: 4, connector: 8 }, targets: Object.fromEntries([campus, building, floor, room].map(id => [id, [0]])), room_targets: [room] },
            'indoor.json': { [floor]: { plate, cores } },
            'models.json': { forbidden: true }, 'basemap.pmtiles': 'obsolete', 'style.json': { obsolete: true },
        };
        await Promise.all(Object.entries(files).map(([name, data]) => put(join(space, name), data)));
        await put(join(layers, 'buildings.geojson'), { features: [{ properties: { id: building, levels: 1, height_m: 3.4 }, geometry }] });
        await put(join(layers, 'context_buildings.geojson'), { features: [] });
        const { assets } = twinFixture();
        const { places } = await stageMapSpace({ dir: source, layers, twin: assets, manifest: {
            map_version: 'map-v1.0.0', formats: { twin: TWIN_FORMAT, wayfind: WAYFIND_FORMAT }, artifacts: {}, layers: {},
        } }, [campus], out);
        const result = join(out, 'space', campus);
        expect((await readdir(result)).sort()).toEqual(['entities.json', 'model.json', 'network.json', 'twin']);
        expect((await readdir(join(result, 'twin'))).sort()).toEqual(['manifest.json', 'twin.pack']);
        expect(await readFile(join(result, 'network.json'))).toEqual(await readFile(join(space, 'network.json')));
        expect(await readFile(join(result, 'twin/twin.pack'))).toEqual(assets.pack.data);
        const model = JSON.parse(await readFile(join(result, 'model.json'), 'utf8'));
        expect(model.buildings[0]).toMatchObject({ id: building, geometry });
        expect(model.floors).toEqual({ [floor]: { level: -1, plate, cores, rooms: [{ id: room, geometry }] } });
        expect(places.map(item => item.id)).toEqual([campus, building, floor, room]);
        expect(places[2]).toMatchObject({ parent: building, levels: -1 });
        expect(places[3]).toMatchObject({ parent: floor, names: [room, 'B01测试'], routing: { id: room, type: 'target' } });
        expect(places[3]).not.toHaveProperty('geometry');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
