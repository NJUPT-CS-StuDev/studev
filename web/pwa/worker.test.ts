import { describe, expect, it, vi } from 'vitest';
import { buildWorker } from './build-worker';
import { runInNewContext } from 'node:vm';
import { CAMPUS_RELEASE_V5_PATH, V5_DATA_CACHE, V5_META_CACHE } from '../campus/world/release';

const origin = 'https://campus.example';
const worker = buildWorker('fixture', origin);
const mapAsset = '/space/v5-map1/仙林/twin/twin.pack';
const release = (version = 'v5-fixture') => {
    const before = '/space/v5-map1/仙林/twin/';
    const manifest = { url: before + 'manifest.json', bytes: 100, sha256: 'a'.repeat(64) };
    const pack = { url: before + 'twin.pack', bytes: 128, sha256: 'b'.repeat(64) };
    const all = ['/entities.json', '/model.json', '/network.json'].map(path => '/space/v5-map1/仙林' + path).concat(manifest.url, pack.url);
    return { version, base: `/data/${version}`, built_at: '2026-11-17T12:00:00Z', teaching: 'fall', rooms: 'fall', exams: null, labs: null,
        map_base: '/space/v5-map1', knowledge_base: '/knowledge/v5-k1', search_base: '/search/v5-s1', texts_base: '/texts/v5-s1',
        formats: { search: 'wasm-search-bundle-v6', twin: 'njupt-twin/2', wayfind: 'wayfind-graph/2' },
        twin: { manifest, pack }, core: all, all };
};

function harness() {
    const stores = new Map<string, Map<string, Response>>();
    const listeners = new Map<string, (event: unknown) => void>();
    const messages: unknown[] = [];
    const key = (input: string | Request) => new URL(typeof input === 'string' ? input : input.url, origin).href;
    const caches = {
        async open(name: string) {
            const store = stores.get(name) || new Map<string, Response>(); stores.set(name, store);
            return { async match(input: string | Request) { return store.get(key(input))?.clone(); }, async put(input: string | Request, response: Response) { store.set(key(input), response.clone()); }, async keys() { return [...store.keys()].map(url => new Request(url)); }, async delete(input: string | Request) { return store.delete(key(input)); } };
        }, async keys() { return [...stores.keys()]; }, async delete(name: string) { return stores.delete(name); },
    };
    const fetch = vi.fn(async (input: string | Request) => {
        const path = new URL(typeof input === 'string' ? input : input.url, origin).pathname;
        if (path === '/app-release.json') return new Response(JSON.stringify({ campus_entry: `${origin}/campus-release.json` }), { headers: { 'Content-Type': 'application/json' } });
        if (path === CAMPUS_RELEASE_V5_PATH) return Response.json(release());
        if (path.endsWith('/twin.pack')) return new Response(new Uint8Array([0, 1, 2, 3, 4, 5]), { headers: { 'Content-Type': 'application/octet-stream' } });
        if (path === '/_astro/app.js') return new Response('import "./chunk.js";', { headers: { 'Content-Type': 'application/javascript' } });
        if (path === '/_astro/chunk.js') return new Response('const wasm=`/_astro/kernel.wasm`; const imports={"./kernel_bg.js":{}};', { headers: { 'Content-Type': 'application/javascript' } });
        if (path.startsWith('/space/')) return Response.json({});
        if (path.startsWith('/_astro/')) return new Response('asset');
        return new Response('<script src="/_astro/app.js"></script>', { headers: { 'Content-Type': 'text/html' } });
    });
    runInNewContext(worker, {
        self: { location: { origin }, clients: { matchAll: async () => [{ postMessage: (message: unknown) => messages.push(message) }], claim: async () => undefined }, addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener), skipWaiting: vi.fn() },
        URL, Request, Response, Headers, AbortController, AbortSignal, setTimeout, clearTimeout, caches, fetch, console, Uint8Array, Uint32Array, TextEncoder,
    });
    async function dispatch(type: string, request?: Request, data?: unknown) {
        let response: Promise<Response> | undefined;
        const waits: Promise<unknown>[] = [];
        listeners.get(type)?.({ request, data, respondWith: (value: Promise<Response>) => { response = value; }, waitUntil: (value: Promise<unknown>) => waits.push(value) });
        const result = response ? await response : undefined;
        await Promise.all(waits);
        return result;
    }
    const save = (all = false, version = 'v5-fixture') => dispatch('message', undefined, { type: 'SAVE_OFFLINE', version, all });
    return { stores, messages, fetch, dispatch, caches, save };
}

describe('offline worker', () => {
    it('warms the shell, its imported chunks/WASM and the entire current campus archive', async () => {
        const app = harness(); await app.dispatch('install');
        expect(app.stores.has(V5_DATA_CACHE)).toBe(false);
        await app.save();
        const shell = app.stores.get('studev-shell-v5-fixture')!;
        expect(shell.has(`${origin}/map/`)).toBe(true);
        expect(shell.has(`${origin}/_astro/chunk.js`)).toBe(true);
        expect(shell.has(`${origin}/_astro/kernel.wasm`)).toBe(true);
        expect(shell.has(`${origin}/_astro/kernel_bg.js`)).toBe(false);
        expect(app.stores.get(V5_DATA_CACHE)?.has(new URL(mapAsset, origin).href)).toBe(true);
        expect(app.messages).toContainEqual({ type: 'OFFLINE_READY', version: 'v5-fixture', all: false, failed: 0 });
    });
    it('serves correct Twinview pack ranges offline without storing a partial response', async () => {
        const app = harness(); await app.dispatch('install'); await app.save(); app.fetch.mockRejectedValue(new Error('offline'));
        const response = await app.dispatch('fetch', new Request(`${origin}${mapAsset}`, { headers: { Range: 'bytes=2-4' } }));
        expect(response?.status).toBe(206);
        expect(response?.headers.get('Content-Range')).toBe('bytes 2-4/6');
        expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([2, 3, 4]);
        const invalid = await app.dispatch('fetch', new Request(`${origin}${mapAsset}`, { headers: { Range: 'bytes=7-' } }));
        expect(invalid?.status).toBe(416);
        const cached = await (await app.caches.open(V5_DATA_CACHE)).match(mapAsset);
        expect(cached?.status).toBe(200);
    });
    it('forwards an uncached search range and returns its partial response without fetching or caching the whole pack', async () => {
        const app = harness();
        const pack = `${origin}/search/v5-s1/pack-0.wsb`;
        app.fetch.mockImplementation(async input => {
            expect(input).toBeInstanceOf(Request);
            expect((input as Request).headers.get('Range')).toBe('bytes=2-4');
            return new Response(new Uint8Array([2, 3, 4]), { status: 206, headers: { 'Content-Range': 'bytes 2-4/16777216' } });
        });
        const response = await app.dispatch('fetch', new Request(pack, { headers: { Range: 'bytes=2-4' } }));
        expect(response?.status).toBe(206);
        expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([2, 3, 4]);
        expect(app.fetch).toHaveBeenCalledTimes(1);
        expect(await (await app.caches.open(V5_DATA_CACHE)).match(pack)).toBeUndefined();
    });
    it('does not intercept or cache account, form or submission requests', async () => {
        const app = harness();
        for (const path of ['/account/', '/forms/?id=private', '/api/platform/collections', '/members/']) {
            expect(await app.dispatch('fetch', new Request(`${origin}${path}`))).toBeUndefined();
        }
        expect(app.fetch).not.toHaveBeenCalled();
    });
    it('revalidates only well-formed v5 metadata without requiring a new worker', async () => {
        const app = harness(); await app.dispatch('install');
        app.fetch.mockResolvedValue(Response.json(release('v5-next')));
        const response = await app.dispatch('fetch', new Request(`${origin}${CAMPUS_RELEASE_V5_PATH}`));
        expect((await response!.json()).version).toBe('v5-next');
        app.fetch.mockImplementation(async () => Response.json({ ...release(), formats: { wayfind: 'wayfind-graph/1' } }));
        const fallback = await app.dispatch('fetch', new Request(`${origin}${CAMPUS_RELEASE_V5_PATH}`));
        expect((await fallback!.json()).version).toBe('v5-next');
        expect(app.messages.some(message => (message as { type: string }).type === 'DATA_UPDATE')).toBe(false);
    });
    it('retains a withdrawal across a late metadata response and an outage', async () => {
        const app = harness();
        const request = new Request(origin + CAMPUS_RELEASE_V5_PATH);
        const withdrawn = { ...release('v5-new'), built_at: '2026-11-18T00:00:00Z' };
        const older = Promise.withResolvers<Response>();
        const started = Promise.withResolvers<void>();
        app.fetch.mockImplementationOnce(() => { started.resolve(); return older.promise; })
            .mockResolvedValueOnce(Response.json(withdrawn))
            .mockRejectedValueOnce(new Error('offline'));
        const late = app.dispatch('fetch', request);
        await started.promise;
        expect(await (await app.dispatch('fetch', request))!.json()).toEqual(withdrawn);
        older.resolve(Response.json(release('v5-old')));
        expect(await (await late)!.json()).toEqual(withdrawn);
        expect(await (await app.dispatch('fetch', request))!.json()).toEqual(withdrawn);
    });
    it('keeps the local app when campus files fail and retries only missing resources', async () => {
        const newer = harness();
        const original = newer.fetch.getMockImplementation()!;
        newer.fetch.mockImplementation(async input => new URL(typeof input === 'string' ? input : input.url, origin).pathname === CAMPUS_RELEASE_V5_PATH
            ? Response.json(release('v5-next')) : original(input));
        await newer.dispatch('install'); await newer.save(false, 'v5-next');
        expect(newer.messages).toContainEqual({ type: 'OFFLINE_READY', version: 'v5-next', all: false, failed: 0 });
        const broken = harness();
        const real = broken.fetch.getMockImplementation()!;
        broken.fetch.mockImplementation(async input => new URL(typeof input === 'string' ? input : input.url, origin).pathname.endsWith('/twin.pack') ? new Response(null, { status: 503 }) : real(input));
        await broken.dispatch('install'); await broken.dispatch('activate'); await broken.save();
        expect(broken.messages).toContainEqual({ type: 'OFFLINE_PARTIAL', version: 'v5-fixture', all: false, failed: 1 });
        expect(broken.stores.get(V5_DATA_CACHE)?.has(origin + '/__studev_offline_ready__')).toBe(false);
        broken.fetch.mockClear().mockImplementation(real);
        await Promise.all([broken.save(), broken.save()]);
        expect(broken.fetch).toHaveBeenCalledTimes(2);
        expect(broken.messages.at(-1)).toMatchObject({ type: 'OFFLINE_READY' });
    });
    it('ties offline receipts and pruning to the reader-approved edition', async () => {
        const app = harness();
        await app.save(true);
        const marker = async () => (await (await app.caches.open(V5_DATA_CACHE)).match('/__studev_offline_ready__'))!.json();
        await app.save(false);
        expect(await marker()).toEqual({ version: 'v5-fixture', all: true });
        const cache = 'wasm-search ' + origin + '/search/v5-s1/index';
        await app.caches.open(cache);
        const real = app.fetch.getMockImplementation()!;
        const serve = (version: string) => app.fetch.mockImplementation(async input =>
            new URL(typeof input === 'string' ? input : input.url, origin).pathname === CAMPUS_RELEASE_V5_PATH
                ? Response.json({ ...release(version), search_base: '/search/v5-s2' }) : real(input));
        serve('v5-next');
        await app.save(false); // A newer, unaccepted release is available.
        expect(app.messages.at(-1)).toMatchObject({ type: 'OFFLINE_PARTIAL', version: 'v5-fixture' });
        expect(await marker()).toEqual({ version: 'v5-fixture', all: true });
        expect(await app.caches.keys()).toContain(cache);
        await app.save(false, 'v5-next');
        expect(await marker()).toEqual({ version: 'v5-next', all: false });
        expect(await app.caches.keys()).not.toContain(cache);
        serve('v5-fixture');
        await app.save(true);
        expect(app.messages.at(-1)).toMatchObject({ type: 'OFFLINE_PARTIAL', version: 'v5-fixture' });
        expect(await marker()).toEqual({ version: 'v5-next', all: false });
    });
    it('starts offline with no campus pointer, but refuses a missing application dependency', async () => {
        const app = harness();
        await app.dispatch('install'); await app.dispatch('activate');
        app.fetch.mockRejectedValue(new Error('offline'));
        await app.save();
        expect(app.messages.at(-1)).toEqual({ type: 'OFFLINE_PARTIAL', version: 'v5-fixture' });
        const page = await app.dispatch('fetch', { url: origin + '/', method: 'GET', mode: 'navigate', headers: new Headers() } as Request);
        expect(await page?.text()).toContain('/_astro/app.js');
        const imported = await app.dispatch('fetch', new Request(origin + '/_astro/kernel.wasm'));
        expect(imported?.ok).toBe(true);
        const broken = harness();
        const real = broken.fetch.getMockImplementation()!;
        broken.fetch.mockImplementation(async input => String(input).endsWith('/kernel.wasm') ? new Response(null, { status: 503 }) : real(input));
        await expect(broken.dispatch('install')).rejects.toThrow('app shell is not saved');
    });
    it('ignores the global legacy app entry and leaves a previously installed 4.5 cache untouched', async () => {
        const app = harness();
        const metadata = await app.caches.open('studev-current-campus');
        const legacyAssets = await app.caches.open('studev-public-data');
        const legacyEntry = `${origin}/campus-release.json`;
        await metadata.put('https://studev.cn/app-release.json', Response.json({ campus_entry: legacyEntry, android: { versionName: '4.5.0' } }));
        await metadata.put(legacyEntry, new Response('exact-legacy-release'));
        await legacyAssets.put('/space/legacy/仙林/network.json', new Response('exact-legacy-graph'));
        await app.caches.open('studev-shell-4.5.0');
        await app.dispatch('install'); await app.dispatch('activate'); await app.save();
        const requests = app.fetch.mock.calls.map(([input]) => String(input));
        expect(requests).toContain(`${origin}${CAMPUS_RELEASE_V5_PATH}`);
        expect(requests).not.toContain(legacyEntry);
        expect(requests.some(url => url.endsWith('/app-release.json'))).toBe(false);
        expect(await (await metadata.match(legacyEntry))?.text()).toBe('exact-legacy-release');
        expect(await (await legacyAssets.match('/space/legacy/仙林/network.json'))?.text()).toBe('exact-legacy-graph');
        expect(await app.caches.keys()).toContain('studev-shell-4.5.0');
        expect(await app.caches.keys()).toContain(V5_META_CACHE);
        app.fetch.mockRejectedValue(new Error('offline'));
        const response = await app.dispatch('fetch', new Request(`${origin}${mapAsset}`, { headers: { Range: 'bytes=0-1' } }));
        expect(response?.status).toBe(206);
    });
    it('leaves isolated game pages and engine files to the browser HTTP cache', async () => {
        const app = harness();
        for (const path of ['/world', '/world/?at=library', '/world/runtime/']) {
            const request = { url: `${origin}${path}`, method: 'GET', mode: 'navigate', headers: new Headers() } as unknown as Request;
            expect(await app.dispatch('fetch', request)).toBeUndefined();
        }
        expect(await app.dispatch('fetch', new Request(`${origin}/world/assets/7/luanti.wasm`))).toBeUndefined();
        expect(app.fetch).not.toHaveBeenCalled();
    });
    it('shows current online HTML, saves its full asset graph, and falls back to the saved page during outages', async () => {
        const app = harness();
        const html = (asset: string) => new Response(`<script type="module" src="/_astro/${asset}"></script>`, { headers: { 'Content-Type': 'text/html' } });
        const navigate = (path: string) => app.dispatch('fetch', { url: `${origin}${path}`, method: 'GET', mode: 'navigate', headers: new Headers() } as unknown as Request);
        let build = 'one.js';
        app.fetch.mockImplementation(async (input: string | Request) => {
            const path = new URL(typeof input === 'string' ? input : input.url, origin).pathname;
            if (path === '/forms/') return html(build);
            if (path === `/_astro/${build}`) return new Response(`import "./${build.replace('.js', '-lazy.js')}";`, { headers: { 'Content-Type': 'application/javascript' } });
            return new Response('chunk', { headers: { 'Content-Type': 'application/javascript' } });
        });
        expect(await (await navigate('/forms/'))!.text()).toContain('one.js');
        const shell = app.stores.get('studev-shell-v5-fixture')!;
        expect([...shell.keys()].sort()).toEqual([`${origin}/_astro/one-lazy.js`, `${origin}/_astro/one.js`, `${origin}/forms/`]);
        build = 'two.js';
        app.fetch.mockClear();
        expect(await (await navigate('/forms/'))!.text()).toContain('two.js');
        expect([...shell.keys()].sort()).toEqual([`${origin}/_astro/two-lazy.js`, `${origin}/_astro/two.js`, `${origin}/forms/`]);
        app.fetch.mockResolvedValue(new Response(null, { status: 503 }));
        expect(await (await navigate('/forms/'))!.text()).toContain('two.js');
        app.fetch.mockResolvedValue(new Response(null, { status: 404 }));
        expect((await navigate('/forms/'))?.status).toBe(404);
        app.fetch.mockRejectedValue(new Error('offline'));
        expect(await (await navigate('/forms/'))!.text()).toContain('two.js');
        expect(await navigate('/never-seen/')).toMatchObject({ type: 'error' });
    });
    it('retires only stale v5 search cache entries', async () => {
        const app = harness();
        const paths = ['/search/s0/', '/data/old/entities/course-search/', '/search/v5-s0/', '/search/v5-s1/', '/data/v5-old/entities/course-search/', '/data/v5-fixture/entities/course-search/'];
        for (const path of paths) await app.caches.open(`wasm-search ${origin}${path}`);
        await app.dispatch('install'); await app.save();
        const kept = (await app.caches.keys()).filter(name => name.startsWith('wasm-search ')).sort();
        expect(kept).toEqual([paths[0], paths[1], paths[3], paths[5]].map(path => `wasm-search ${origin}${path}`).sort());
    });
});
