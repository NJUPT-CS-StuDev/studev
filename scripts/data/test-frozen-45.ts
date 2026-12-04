import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export function legacyFixture(version = 'r4') {
    const base = '/data/' + version, map_base = '/space/map-v4', knowledge_base = '/knowledge/k4';
    const search_base = '/search/s4', search_stable_base = '/search/s4-base', texts_base = '/texts/s4';
    const pointer = {
        version, built_at: '2026-11-22T01:02:03Z', teaching: 'fall', exams: null, labs: null, rooms: 'fall',
        map_version: 'map-v0.9.2', data_version: 'd1', knowledge_version: 'k4',
        base, map_base, knowledge_base, search_base, search_stable_base, texts_base,
        formats: { models: 'models-planes-v1', search: 'wasm-search-bundle-v6' },
    };
    const files: Record<string, string | Buffer> = {
        [base + '/rooms/index.json']: '{"rooms":[]}',
        [map_base + '/仙林/style.json']: '{"glyphs":"{assets}/fonts/{fontstack}/{range}.pbf","sources":{"basemap":{"url":"pmtiles://{data}/basemap.pmtiles"}}}',
        [map_base + '/assets/fonts/default/0-255.pbf']: Buffer.from([0, 1, 255]),
        [map_base + '/仙林/basemap.pmtiles']: Buffer.from([1, 2, 3]),
        [knowledge_base + '/knowledge.json']: '{"courses":[],"topics":[{"path":"topics/甲#乙.md"}],"materials":[]}',
        [knowledge_base + '/topics/甲#乙.md']: '# exact markdown\r\n',
        [search_base + '/manifest.json']: '{"packs":["../s4-base/pack-000.bin","pack-000.bin"]}',
        [search_base + '/pack-000.bin']: Buffer.from([4, 20, 30]),
        [search_stable_base + '/pack-000.bin']: Buffer.from([4, 40, 30]),
        [texts_base + '/00.json']: '{"exact":"legacy"}\n',
    };
    const all = Object.keys(files);
    const release = { ...pointer, all, core: [map_base + '/仙林/style.json'],
        bytes: Object.values(files).reduce((sum, file) => sum + Buffer.byteLength(file), 0) };
    const roots = { '/campus-release.json': JSON.stringify(release, null, 2) + '\r\n',
        '/campus-pointer.json': JSON.stringify(pointer) + '\n' };
    return { files, roots, pointer, release };
}

export async function startSite(fixture = legacyFixture()) {
    const requests: { path: string; encoding?: string; range?: string; cache?: string; live: boolean }[] = [];
    let published: string | undefined;
    let intercept: (path: string, reads: number, inPublished: boolean) => { value?: string | Buffer; status?: number; headers?: Record<string, string> } | undefined =
        () => undefined;
    const server = createServer(async (request, response) => {
        const path = decodeURIComponent(new URL(request.url!, 'http://127.0.0.1').pathname);
        requests.push({ path, encoding: request.headers['accept-encoding'], range: request.headers.range, cache: request.headers['cache-control'], live: !!published });
        const forced = intercept(path, requests.filter(row => row.path === path).length, !!published);
        try {
            const payload = forced?.value ?? (published ? await readFile(join(published, path))
                : ((fixture.roots as typeof fixture.files)[path] ?? fixture.files[path]));
            const bytes = payload === undefined ? Buffer.alloc(0) : Buffer.from(payload);
            const partial = request.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
            if (partial && !forced?.status) {
                const offset = Number(partial[1]), last = Number(partial[2]);
                response.writeHead(206, {
                    'Content-Range': `bytes ${offset}-${last}/${bytes.length}`, 'Content-Length': last - offset + 1, 'Content-Type': 'application/octet-stream',
                    'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length', ...forced?.headers,
                }).end(bytes.subarray(offset, last + 1));
            } else response.writeHead(forced?.status ?? (payload === undefined ? 404 : 200), {
                'Content-Length': bytes.length, ...forced?.headers,
            }).end(bytes);
        } catch { response.writeHead(404).end(); }
    });
    await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing loopback address');
    return {
        origin: `http://127.0.0.1:${address.port}`, requests, fixture,
        replaceWith(value: string) { published = value; },
        change(handler: typeof intercept) { intercept = handler; },
        async close() { server.closeAllConnections(); await new Promise<void>(ok => server.close(() => ok())); },
    };
}
