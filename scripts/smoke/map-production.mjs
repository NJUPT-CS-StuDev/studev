// Exercise the assets as deployed, never by running Astro dev or substituting engine files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { v5Inventory } from '../data/channel-v5.ts';
import { verifyVersionedTwin } from '../data/twin.ts';
import { verifyGraphFiles } from '../data/space-contract.ts';
import { CAMPUS_RELEASE_V5_PATH, CAMPUS_POINTER_V5_PATH, campusPointer } from '../../web/campus/world/release.ts';

const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.css': 'text/css; charset=utf-8',
    '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
};
const wasmHeader = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const fileHash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function pathOf(url) {
    const path = decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname);
    if (path.includes('\\') || path.includes('\0') || path.split('/').some(piece => piece === '..' || piece === '.')) throw new Error('invalid URL path');
    return path;
}

async function containedFile(root, path) {
    const file = resolve(root, '.' + path);
    const inside = relative(root, file);
    if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith('..' + sep)) return undefined;
    const info = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    return info?.isFile() && await realpath(file) === file ? { file, size: info.size } : undefined;
}

function byteRange(value, size) {
    if (!value) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(value);
    if (!match || (!match[1] && !match[2]) || !size) return false;
    let start, end;
    if (!match[1]) {
        const count = Number(match[2]);
        if (!Number.isSafeInteger(count) || !count) return false;
        start = Math.max(0, size - count);
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : size - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false;
        end = Math.min(end, size - 1);
    }
    return { start, end };
}

export async function listenStatic(directory, data, served) {
    const root = await realpath(directory);
    const server = createServer(async (req, res) => {
        const headers = data ? {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Range',
            'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range',
        } : {};
        try {
            if (data && req.method === 'OPTIONS') return res.writeHead(204, headers).end();
            if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, headers).end();
            const path = pathOf(req.url);
            if (!data) headers['Cache-Control'] = path.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : 'no-cache';
            const virtual = data?.entries.get(path);
            if (virtual) {
                const body = req.method === 'HEAD' ? undefined : virtual;
                return res.writeHead(200, { ...headers, 'Content-Type': types['.json'], 'Content-Length': virtual.length }).end(body);
            }
            const asset = data ? data.files.get(path) :
                await containedFile(root, path.endsWith('/') ? path + 'index.html' : path);
            if (!asset) return res.writeHead(404, headers).end(); // In particular, no index.html fallback for missing code.
            const range = byteRange(req.headers.range, asset.size);
            const type = types[extname(path).toLowerCase()] ?? (path.endsWith('/') ? types['.html'] : 'application/octet-stream');
            const common = { ...headers, 'Accept-Ranges': 'bytes', 'Content-Type': type };
            if (range === false) return res.writeHead(416, { ...common, 'Content-Range': 'bytes */' + asset.size }).end();
            if (range) {
                const { start, end } = range;
                res.writeHead(206, { ...common, 'Content-Length': end - start + 1,
                    'Content-Range': 'bytes ' + start + '-' + end + '/' + asset.size });
            } else {
                res.writeHead(200, { ...common, 'Content-Length': asset.size });
            }
            if (req.method === 'HEAD') return res.end();
            if (served && path.endsWith('.wasm')) res.once('finish', () => served({ path, status: res.statusCode,
                bytes: range ? range.end - range.start + 1 : asset.size }));
            await pipeline(createReadStream(asset.file, range ?? undefined), res);
        } catch {
            if (!res.headersSent && !res.destroyed) res.writeHead(400, headers).end();
            else res.destroy();
        }
    });
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    return { origin: 'http://127.0.0.1:' + server.address().port,
        close: () => new Promise(ok => { server.close(ok); server.closeAllConnections(); }) };
}

/** Use the exact published bytes in both the map and application browser scenarios. */
export async function serveSnapshot(repo, version) {
    const data = await authenticData(repo, process.env.STUDEV_MAP_SMOKE_DATA_DIR);
    assert.equal(data.snapshot.version, version);
    const site = await listenStatic(data.directory, data);
    return { close: site.close, async route(route) {
        const { pathname, search } = new URL(route.request().url());
        const response = await route.fetch({ url: site.origin + pathname + search });
        await route.fulfill({ response });
    } };
}

export async function authenticData(repo, staged) {
    const directory = await realpath(staged ? resolve(staged) : join(repo, 'public'));
    const releaseFile = staged ? join(directory, CAMPUS_RELEASE_V5_PATH.slice(1)) :
        join(repo, '.data/campus-release.json');
    const raw = await readFile(releaseFile).catch(error => {
        throw new Error('Install a complete v5 snapshot with npm run data:pull, or set STUDEV_MAP_SMOKE_DATA_DIR to a prepared site directory.', { cause: error });
    });
    const snapshot = JSON.parse(raw);
    const paths = v5Inventory(snapshot);
    const files = new Map();
    let bytes = 0;
    for (let i = 0; i < paths.length; i += 32) {
        const verified = await Promise.all(paths.slice(i, i + 32).map(async path => {
            const asset = await containedFile(directory, path);
            assert(asset, 'Incomplete v5 map-smoke fixture: ' + path);
            return [path, asset];
        }));
        for (const [path, asset] of verified) { files.set(path, asset); bytes += asset.size; }
    }
    assert.equal(bytes, snapshot.bytes, 'v5 fixture resource byte sum');
    const derived = Buffer.from(JSON.stringify(campusPointer(snapshot)));
    const pointer = staged ? await readFile(join(directory, CAMPUS_POINTER_V5_PATH.slice(1))) : derived;
    assert.deepEqual(JSON.parse(pointer), JSON.parse(derived), 'v5 release and pointer must name the same snapshot');
    await verifyVersionedTwin(directory, snapshot.twin);
    await verifyGraphFiles(directory, snapshot);
    const manifest = JSON.parse(await readFile(files.get(snapshot.twin.manifest.url).file));
    return { directory, snapshot, manifest, files, entries: new Map([
        [CAMPUS_RELEASE_V5_PATH, raw], [CAMPUS_POINTER_V5_PATH, pointer],
    ]) };
}

async function backendDigests() {
    let entry;
    try { entry = dirname(fileURLToPath(import.meta.resolve('twinview'))); }
    catch (cause) { throw new Error('Install the pinned dual + WebGPU-only Twinview package before npm run build and npm run test:site.', { cause }); }
    const one = async variant => {
        const wasm = await readFile(join(entry, 'pkg', variant, 'twinview_bg.wasm'));
        assert(wasm.subarray(0, 8).equals(wasmHeader), 'invalid installed ' + variant + ' wasm');
        return fileHash(wasm);
    };
    const preferred = await one('webgpu-only'), fallback = await one('dual');
    assert.notEqual(preferred, fallback, 'this product must carry separate WebGPU-only and fallback binaries');
    return { preferred, fallback };
}

export function assertRendererAsset({ status, type, body }, kind, url) {
    assert.equal(status, 200, 'Renderer ' + kind + ' HTTP status at ' + url);
    if (kind === 'WASM') {
        assert.match(type, /^application\/wasm(?:;|$)/i, 'Renderer WASM MIME at ' + url);
        assert(body.subarray(0, 8).equals(wasmHeader), 'Renderer response is not WASM v1 at ' + url);
    } else {
        assert.match(type, /^(?:text|application)\/javascript(?:;|$)/i, 'Renderer JavaScript MIME at ' + url);
        assert(body.length > 512 && !/^\s*</.test(body.toString('utf8', 0, 128)), 'Renderer JS is empty or HTML at ' + url);
    }
}

export function scoreFrame(pixels, width, height) {
    const bins = new Map(), regions = Array.from({ length: 24 }, () => new Map());
    const edges = Array(24).fill(0);
    const contrast = (a, b) => Math.max(Math.abs(pixels[a] - pixels[b]),
        Math.abs(pixels[a + 1] - pixels[b + 1]), Math.abs(pixels[a + 2] - pixels[b + 2])) >= 16;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = 3 * (y * width + x);
        const color = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3);
        const cell = Math.floor(4 * y / height) * 6 + Math.floor(6 * x / width);
        const region = regions[cell];
        if ((x > 0 && contrast(i, i - 3)) || (y > 0 && contrast(i, i - 3 * width))) edges[cell]++;
        region.set(color, (region.get(color) ?? 0) + 1);
        bins.set(color, (bins.get(color) ?? 0) + 1);
    }
    const activeRegions = regions.filter(region =>
        [...region.values()].filter(n => n >= 4).length >= 4).length;
    const different = 1 - Math.max(0, ...bins.values()) / (width * height);
    const colors = [...bins.values()].filter(n => n >= 4).length;
    const detailRegions = edges.filter(count => count >= 4).length;
    const detailFraction = edges.reduce((a, b) => a + b) / (width * height);
    return { accepted: colors >= 12 && different >= 0.18 && activeRegions >= 5 && detailRegions >= 4 && detailFraction >= 0.005,
        colors, different, activeRegions, detailRegions, detailFraction };
}

function assertDriver(info, profile, backend, scenario) {
    const soft = /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render|\bwarp\b/i;
    if (scenario === 'adapter-unavailable') assert(info.denied > 0, 'The fallback test did not actually deny an adapter request');
    if (backend === 'webgpu') {
        assert(info.gpu.some(a => a.fallback !== true && !soft.test([a.vendor, a.architecture, a.description].join(' ')) &&
            (a.fallback === false || a.vendor || a.description)), 'Hardware WebGPU adapter was not verified: ' + JSON.stringify(info));
    } else {
        assert(info.gl, 'WebGL2 renderer identity unavailable; the selected hardware/software profile cannot be certified');
        assert.equal(soft.test(info.gl), profile === 'software', 'Unexpected WebGL2 driver for ' + profile + ': ' + info.gl);
    }
}

async function renderedPixels(page, expectedType, responseEvidence, capture) {
    const canvas = page.locator('canvas.twin');
    let last;
    // A software GPU on a CI runner can take seconds per frame: a slow frame is retried, only no frame at all fails.
    for (const until = Date.now() + 90_000; Date.now() < until;) {
        const broken = responseEvidence.find(res => res.status() >= 400 &&
            /(?:twinview[^/]*\.(?:js|wasm)|\/pkg\/(?:dual|webgpu-only)\/)/i.test(pathOf(res.url())));
        if (broken) throw new Error('Renderer resource HTTP ' + broken.status() + ': ' + new URL(broken.url()).pathname);
        const contexts = await page.evaluate(() => window.__mapProductionContexts ?? []);
        if (contexts.includes(expectedType) && await canvas.isVisible()) {
            const screenshot = await canvas.screenshot({ timeout: 15_000, animations: 'allow',
                // Leave the real renderer, layout and dimensions intact; labels/UI cannot count as rendered geometry.
                style: '* {visibility: hidden !important} canvas.twin {visibility: visible !important; background: transparent !important}',
            }).catch(error => { if (error?.name === 'TimeoutError') return null; throw error; });
            if (!screenshot) continue;
            const width = 120, height = 80;
            last = scoreFrame(await sharp(screenshot).resize(width, height, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer(), width, height);
            if (last.accepted) {
                if (capture) await writeFile(capture, screenshot);
                return { frame: last, contexts, screenshotSHA256: fileHash(screenshot) };
            }
        }
        await new Promise(ok => setTimeout(ok, 250));
    }
    throw new Error('No meaningful ' + expectedType + ' campus canvas frame (last pixel score: ' + JSON.stringify(last ?? null) + ')');
}

async function responseBytes(response) {
    return { status: response.status(), type: response.headers()['content-type'] ?? '', body: await response.body() };
}

// Inspect the emitted files to locate the two compiled module/WASM pairs, then request those
// exact URLs over HTTP; a 200/HTML app-shell fallback, wrong binary, or missing JS must fail.
// This stage runs even on headless CI, where SwiftShader cannot certify a hardware WebGPU frame.
export async function publishedPairs(dist, origin, digests) {
    const assets = join(dist, '_astro');
    const names = await readdir(assets);
    const entries = await Promise.all(names.filter(name => name.endsWith('.wasm')).map(async name =>
        [name, fileHash(await readFile(join(assets, name)))]));
    const modules = await Promise.all(names.filter(name => /\.m?js$/.test(name)).map(async name =>
        [name, await readFile(join(assets, name), 'utf8')]));
    const proof = {};
    for (const [mode, digest] of Object.entries(digests)) {
        const wasmFiles = entries.filter(([, hash]) => hash === digest).map(([name]) => name);
        assert(wasmFiles.length, 'Missing compiled ' + mode + ' WASM in dist/_astro; build with the installed renderer');
        const consumers = new Map(wasmFiles.map(wasm => [wasm, modules.filter(([, code]) =>
            /\bWebAssembly\b/.test(code) && code.includes(wasm)).map(([name]) => name)]));
        const main = wasmFiles.filter(wasm => consumers.get(wasm).some(js => !/\.worker[.-]/.test(js)));
        assert.equal(main.length, 1, 'Cannot identify the compiled ' + mode + ' JS module and its unique application WASM');
        const wasm = main[0], javascript = consumers.get(wasm).filter(js => !/\.worker[.-]/.test(js));
        const pairs = new Set();
        for (const [binary, refs] of consumers) {
            const toCheck = [binary, ...refs];
            for (const name of toCheck) {
                if (pairs.has(name)) continue;
                pairs.add(name);
                const url = '/_astro/' + name, response = await fetch(origin + url, { redirect: 'error' });
                const body = Buffer.from(await response.arrayBuffer());
                const isWasm = name === binary;
                assertRendererAsset({ status: response.status, type: response.headers.get('content-type') ?? '', body },
                    isWasm ? 'WASM' : 'JS', url);
                if (isWasm) assert.equal(fileHash(body), digest, 'HTTP body differs from installed WASM: ' + url);
                else assert(body.toString('utf8').includes(binary), 'Published module points at the wrong binary: ' + url);
            }
        }
        // Vite's separate Worker build can emit an identical binary at a second URL even though the
        // Worker is initialized with a compiled Module. Record static aliases, forbid requesting them.
        proof[mode] = { javascript: javascript.map(n => '/_astro/' + n), wasm: '/_astro/' + wasm, sha256: digest,
            wasmAliases: wasmFiles.filter(f => f !== wasm).map(n => '/_astro/' + n) };
    }
    return proof;
}

async function observeRenderer(responses, origin, pairs, expected) {
    const here = responses.filter(res => new URL(res.url()).origin === origin);
    const result = [];
    for (const [variant, pair] of Object.entries(pairs)) {
        const modules = here.filter(res => pair.javascript.includes(pathOf(res.url())));
        const binaries = here.filter(res => pathOf(res.url()) === pair.wasm);
        assert(!here.some(res => pair.wasmAliases.includes(pathOf(res.url()))),
            'The detail Worker downloaded a second WASM body rather than reusing the compiled module: ' + pair.wasmAliases.join(', '));
        if (!expected.includes(variant)) {
            assert(!modules.length && !binaries.length, 'Unexpected ' + variant + ' renderer download');
            continue;
        }
        assert(modules.length && binaries.length, 'The browser did not receive both halves of the ' + variant + ' renderer');
        for (const res of modules) assertRendererAsset(await responseBytes(res), 'JS', res.url());
        // A decoder Worker can reuse the selected WASM. Check every returned copy, not a fixed request count.
        for (const res of binaries) {
            const wasm = await responseBytes(res);
            assertRendererAsset(wasm, 'WASM', res.url());
            assert.equal(fileHash(wasm.body), pair.sha256, 'Wrong ' + variant + ' binary in browser');
        }
        result.push({ variant, wasmURL: pair.wasm, observedResponses: binaries.length });
    }
    return result;
}

async function observeRange(responses, origin, data) {
    const map = data.snapshot.twin;
    const exact = (res, asset) => new URL(res.url()).origin === origin && pathOf(res.url()) === asset.url;
    const manifest = responses.find(res => exact(res, map.manifest) && res.status() === 200);
    assert(manifest, 'The actual map manifest was not served as HTTP 200');
    assert.equal(fileHash(await manifest.body()), map.manifest.sha256, 'The browser receives the exact staged scene manifest');
    const eager = data.manifest.eager;
    const range = responses.find(res => exact(res, map.pack) && res.status() === 206 &&
        res.request().headers().range === ('bytes=' + eager.offset + '-' + (eager.offset + eager.length - 1)));
    assert(range, 'The actual packed scene eager span did not come from a successful HTTP 206 request');
    assert.equal(range.headers()['content-range'],
        'bytes ' + eager.offset + '-' + (eager.offset + eager.length - 1) + '/' + map.pack.bytes);
    assert.equal(Number(range.headers()['content-length']), eager.length);
    assert(!range.headers()['content-encoding'], 'Range bodies must not be re-compressed by the fixture');
    const pack = await readFile(data.files.get(map.pack.url).file);
    assert((await range.body()).equals(pack.subarray(eager.offset, eager.offset + eager.length)),
        'The successful HTTP 206 body must be the exact staged eager bytes');
    return range.headers()['content-range'];
}

// Script serialized into the real page. It observes the selected module Worker
// without replacing its code, message objects, transfer lists, or scheduling.
export function observeGeometryWorkers() {
    const workers = [], NativeWorker = window.Worker, maxStride = 256 * 1024;
    Object.defineProperty(window, '__mapProductionDetail', { value: workers });

    function packetBytes(message, count) {
        const { header, fields, strides } = message;
        if (typeof header !== 'string' || !Array.isArray(fields) ||
            fields.length !== count || strides?.length !== count) return null;
        const bytes = Array.from(fields, (field, i) => {
            const stride = strides[i];
            return field instanceof Uint8Array && Number.isSafeInteger(stride) && stride > 0 &&
                stride <= maxStride && field.byteLength % stride === 0 ? field.byteLength : -1;
        });
        if (bytes.some(n => n < 0)) return null;
        // A packet with correctly aligned buffers can still be incomplete.
        // Match every field to its size in the backend-neutral WASM header.
        try {
            const h = JSON.parse(header);
            let sizes = h.lengths;
            if (count === 11) {
                if (h.abi !== 1 || h.world.lengths.length !== 5 || h.lamps.lengths.length !== 5 ||
                    h.lamp_size.length !== 2 || h.terrain_lengths.length !== 2 ||
                    !h.lamp_size.every(n => Number.isSafeInteger(n) && n >= 1 && n <= 2048)) return null;
                sizes = [...h.world.lengths, ...h.lamps.lengths.slice(0, 2), h.lamp_size[0] * h.lamp_size[1],
                    ...h.terrain_lengths, h.dry_bytes];
            }
            return Array.isArray(sizes) && sizes.length === count && bytes.every((n, i) => n === sizes[i])
                ? bytes.reduce((total, n) => total + n, 0) : null;
        } catch { return null; }
    }

    const observed = new WeakMap();
    window.Worker = class extends NativeWorker {
        constructor(url, options) {
            super(url, options);
            const path = new URL(url, location.href).pathname;
            const variant = /\/bake-(webgpu-only|dual)\.worker[.-]/.exec(path)?.[1];
            if (!variant) return;
            const rec = { path, variant, module: false, bound: false, eagerFields: 0, eagerInput: 0,
                eagerBytes: 0, palette: false, paletteInput: 0, prepared: 0, installed: 0,
                installedGeometry: 0, error: '' };
            let phase = 'new';
            // A tile is requested until the Worker prepares or skips it, prepared until the runtime acknowledges its
            // install, and may be requested again once the residency budget has evicted it.
            const requested = new Set(), prepared = new Map();
            const tiles = ids => Array.isArray(ids) && ids.every(id => Number.isSafeInteger(id) && id >= 0);
            const fail = message => { if (!rec.error) rec.error = message; };
            this.addEventListener('error', e => fail(e.message || 'Geometry Worker load/compile error'));
            this.addEventListener('messageerror', () => fail('Invalid structured-clone Geometry Worker response'));
            this.addEventListener('message', ({ data }) => {
                if (rec.error) return;
                if (data?.kind === 'error' || data?.error) return fail(data.error || 'Geometry Worker error');
                if (data?.kind === 'bound' && phase === 'binding') {
                    rec.bound = true; phase = 'bound'; return;
                }
                if (data?.kind === 'eager' && phase === 'preparing-eager') {
                    const bytes = packetBytes(data, 11);
                    if (!bytes) return fail('Invalid prepared eager packet (expected 11 complete aligned fields)');
                    rec.eagerFields = data.fields.length; rec.eagerBytes = bytes; phase = 'eager-prepared'; return;
                }
                if (data?.kind === 'palette' && phase === 'setting-palette') {
                    rec.palette = true; phase = 'streaming'; return;
                }
                if (data?.kind === 'detail' && phase === 'streaming' && requested.has(data.id)) {
                    const bytes = packetBytes(data, 5);
                    if (bytes === null) return fail('Invalid prepared detail packet ' + data.id);
                    requested.delete(data.id); prepared.set(data.id, bytes); rec.prepared++; return;
                }
                if (data?.kind === 'skipped' && phase === 'streaming' && tiles(data.ids) && data.ids.length &&
                    data.ids.every(id => requested.has(id))) {
                    for (const id of data.ids) requested.delete(id);
                    return;
                }
                fail('Unexpected Geometry Worker response ' + data?.kind + ' while ' + phase);
            });
            observed.set(this, (message, transfers) => {
                if (rec.error) return;
                const input = message?.bytes;
                const hasTransferredInput = () => input instanceof Uint8Array && input.byteLength > 0 &&
                    (Array.isArray(transfers) ? transfers : transfers?.transfer)?.includes(input.buffer);
                if (message?.kind === 'bind' && phase === 'new' && message.module instanceof WebAssembly.Module) {
                    rec.module = true; phase = 'binding'; return;
                }
                if (message?.kind === 'eager' && phase === 'bound' && typeof message.raw === 'string' &&
                    message.raw.length && hasTransferredInput()) {
                    rec.eagerInput = input.byteLength; phase = 'preparing-eager'; return;
                }
                if (message?.kind === 'palette' && phase === 'eager-prepared' && hasTransferredInput()) {
                    rec.paletteInput = input.byteLength; phase = 'setting-palette'; return;
                }
                if (message?.kind === 'run' && phase === 'streaming' && hasTransferredInput() &&
                    Array.isArray(message.ids) && message.ids.length && new Set(message.ids).size === message.ids.length &&
                    tiles(message.ids) && message.ids.every(id => !requested.has(id) && !prepared.has(id))) {
                    for (const id of message.ids) requested.add(id);
                    return;
                }
                if (message?.kind === 'view' && phase === 'streaming' && tiles(message.ids)) return;
                if (message?.kind === 'hold' && phase === 'streaming' && typeof message.value === 'boolean') return;
                if (message?.kind === 'ack' && phase === 'streaming' && prepared.has(message.id)) {
                    // The released runtime sends this exact tile ID only after finish_detail().
                    if (prepared.get(message.id) > 0) rec.installedGeometry++;
                    rec.installed++; prepared.delete(message.id); return;
                }
                fail('Unexpected Geometry Worker request ' + message?.kind + ' while ' + phase);
            });
            workers.push(rec);
        }
        postMessage(...args) {
            observed.get(this)?.(...args);
            return super.postMessage(...args);
        }
    };
}

export async function smokeProductionMap(repo, options = {}) {
    const dist = await realpath(join(repo, 'dist')).catch(cause => { throw new Error('Run npm run build first; Astro dev does not exercise the deployed assets.', { cause }); });
    assert((await stat(join(dist, 'map/index.html'))).isFile(), 'Missing actual built map page');
    const digests = await backendDigests();
    const product = JSON.parse(await readFile(join(repo, 'product.json')));
    const dataOrigin = new URL(product.campusOrigin).origin;
    const data = await authenticData(repo, options.dataDirectory ?? process.env.STUDEV_MAP_SMOKE_DATA_DIR);
    const transfers = [];
    const app = await listenStatic(dist, undefined, transfer => transfers.push(transfer));
    let source, browser;
    try {
        source = await listenStatic(data.directory, data);
        const exec = options.executablePath ?? process.env.STUDEV_MAP_SMOKE_BROWSER;
        const profile = options.profile ?? process.env.STUDEV_MAP_SMOKE_PROFILE ??
            (process.platform === 'linux' ? 'software' : 'hardware');
        assert(['hardware', 'software'].includes(profile), 'STUDEV_MAP_SMOKE_PROFILE must be hardware or software');
        const pairs = await publishedPairs(dist, app.origin, digests);
        const args = profile === 'software' ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle'] : [];
        try {
            browser = await chromium.launch({ ...(exec ? { executablePath: exec } : {}), headless: true, args });
        } catch (cause) {
            throw new Error('Install the locked Playwright Chromium (npx --no-install playwright-core install --with-deps chromium), or set STUDEV_MAP_SMOKE_BROWSER.', { cause });
        }
        const results = [];
        const artifacts = process.env.STUDEV_MAP_SMOKE_ARTIFACT_DIR;
        if (artifacts) await mkdir(resolve(artifacts), { recursive: true });
        const cases = [['no-webgpu', 'webgl2', ['fallback']]];
        if (profile === 'hardware') cases.unshift(['default', 'webgpu', ['preferred']],
            ['adapter-unavailable', 'webgl2', ['preferred', 'fallback']]);
        for (const [name, contextType, variants] of cases) {
            const context = await browser.newContext({ viewport: { width: 1180, height: 760 }, deviceScaleFactor: 1,
                serviceWorkers: 'block', reducedMotion: 'reduce' });
            const errors = [], transferStart = transfers.length;
            let closing = false;
            try {
                await context.route(/^https?:/, async route => {
                    const url = new URL(route.request().url());
                    if (url.origin === app.origin) return route.continue();
                    if (url.origin !== dataOrigin) return route.abort('blockedbyclient'); // offline, including optional third-party services
                    try {
                        // Only the data origin is remapped. All app JS, WASM, and CSS use the untouched static server.
                        const replay = await route.fetch({ url: source.origin + url.pathname + url.search, maxRedirects: 0 });
                        try { await route.fulfill({ response: replay }); } finally { await replay.dispose(); }
                    } catch (error) {
                        if (closing) return;
                        errors.push('Local fixture ' + url.pathname + ': ' + error.message);
                        await route.abort().catch(() => {});
                    }
                });
                await context.addInitScript(observeGeometryWorkers);
                await context.addInitScript(({ scenario }) => {
                    // Force real WebGL2 fallback by withholding only the browser's WebGPU capability.
                    if (scenario === 'no-webgpu') Object.defineProperty(Navigator.prototype, 'gpu', { configurable: true, get: () => undefined });
                    const driver = { gpu: [], gl: '', denied: 0 };
                    Object.defineProperty(window, '__mapProductionDriver', { value: driver });
                    if (scenario !== 'no-webgpu') {
                        if (!navigator.gpu) throw Error('Hardware profile requires a real WebGPU implementation');
                        const proto = Object.getPrototypeOf(navigator.gpu);
                        const ask = proto.requestAdapter;
                        Object.defineProperty(proto, 'requestAdapter', { configurable: true, value: async function (...args) {
                            if (scenario === 'adapter-unavailable') { driver.denied++; return null; }
                            const adapter = await Reflect.apply(ask, this, args);
                            if (adapter) {
                                const a = adapter.info ?? {};
                                driver.gpu.push({ vendor: a.vendor ?? '', architecture: a.architecture ?? '',
                                    description: a.description ?? '', fallback: a.isFallbackAdapter ?? adapter.isFallbackAdapter ?? null });
                            }
                            return adapter;
                        } });
                    }
                    const calls = [];
                    Object.defineProperty(window, '__mapProductionContexts', { value: calls });
                    const original = HTMLCanvasElement.prototype.getContext;
                    HTMLCanvasElement.prototype.getContext = function (kind, ...parameters) {
                        const result = Reflect.apply(original, this, [kind, ...parameters]);
                        if (result && this.classList.contains('twin') && !calls.includes(kind)) {
                            calls.push(kind);
                            if (kind === 'webgl2') {
                                const ext = result.getExtension('WEBGL_debug_renderer_info');
                                if (ext) driver.gl = result.getParameter(ext.UNMASKED_RENDERER_WEBGL);
                            }
                        }
                        return result;
                    };
                }, { scenario: name });
                const page = await context.newPage(), responses = [];
                context.on('response', response => responses.push(response));
                page.on('pageerror', error => errors.push(error.message));
                const navigation = await page.goto(app.origin + '/map/', { waitUntil: 'domcontentloaded', timeout: 25_000 });
                assert.equal(navigation?.status(), 200, 'The production /map/ page must respond with HTTP 200');
                try {
                    const capture = artifacts && resolve(artifacts, profile + '-' + name + '.png');
                    const pixels = await renderedPixels(page, contextType, responses, capture);
                    assert.deepEqual(pixels.contexts, [contextType], 'The real campus canvas must use just the selected GPU context');
                    // Let same-origin preload responses settle before ruling out an unnecessary variant download.
                    await new Promise(ok => setTimeout(ok, 350));
                    const missingCode = responses.filter(r => r.status() >= 400 &&
                        new URL(r.url()).origin === app.origin && /\.(m?js|wasm)$/.test(pathOf(r.url())));
                    assert.equal(missingCode.length, 0, 'Broken production JS/WASM: ' +
                        missingCode.map(r => r.status() + ' ' + pathOf(r.url())).join(', '));
                    assert.equal(errors.length, 0, 'Production page or snapshot errors: ' + errors.slice(0, 3).join(' | '));
                    const driver = await page.evaluate(() => window.__mapProductionDriver);
                    assertDriver(driver, profile, contextType, name);
                    await page.waitForFunction(() => window.__mapProductionDetail?.some(w => w.error || w.installedGeometry > 0),
                        null, { timeout: 25_000 }).catch(async error => {
                            throw new Error('No installed detail from the production Worker: ' +
                                JSON.stringify(await page.evaluate(() => window.__mapProductionDetail)), { cause: error });
                        });
                    const workers = await page.evaluate(() => window.__mapProductionDetail);
                    assert.equal(workers.length, 1, 'Exactly the selected detail Worker must start');
                    const [worker] = workers;
                    // A refused WebGPU adapter changes the renderer, not an already prepared Worker.
                    const geometryVariants = name === 'adapter-unavailable' ? ['webgpu-only', 'dual'] :
                        contextType === 'webgpu' ? ['webgpu-only'] : ['dual'];
                    assert(geometryVariants.includes(worker.variant), 'Wrong geometry Worker: ' + worker.path);
                    assert(!worker.error && worker.module && worker.bound && worker.eagerFields === 11 &&
                        worker.eagerBytes > 0 && worker.palette && worker.prepared >= worker.installed &&
                        worker.installedGeometry > 0, 'The production Worker never installed rendered detail: ' + JSON.stringify(worker));
                    assert.equal(worker.eagerInput, data.manifest.eager.length, 'Wrong packed eager byte span sent to the Worker');
                    assert.equal(worker.paletteInput, data.manifest.palette.length, 'Wrong packed palette byte span sent to the Worker');
                    const loaded = await observeRenderer(responses, app.origin, pairs, variants);
                    // These are completed bodies observed on the local static server, not resource-timing rows.
                    const wire = transfers.slice(transferStart);
                    for (const [v, pair] of Object.entries(pairs)) {
                        const seen = wire.filter(x => x.path === pair.wasm || pair.wasmAliases.includes(x.path));
                        assert.equal(seen.length, variants.includes(v) ? 1 : 0,
                            'Unexpected number of physical ' + v + ' renderer transfers: ' + JSON.stringify(seen));
                        if (seen.length) assert(seen[0].path === pair.wasm && seen[0].status === 200, 'Wrong physical renderer body');
                    }
                    results.push({ mode: name, backend: contextType, driver, worker, loaded, wire, range: await observeRange(responses, dataOrigin, data), pixels: pixels.frame, screenshotSHA256: pixels.screenshotSHA256 });
                } catch (error) {
                    const relevant = responses.filter(res => /twinview|\/pkg\/|\/twin\.pack/.test(res.url()))
                        .slice(0, 14).map(res => res.status() + ' ' + new URL(res.url()).pathname);
                    throw new Error(name + ': ' + error.message + '; renderer network: ' + relevant.join(', ') +
                        (errors.length ? '; browser errors: ' + errors.slice(0, 3).join(' | ') : ''), { cause: error });
                }
            } finally { closing = true; await context.close(); }
        }
        return { profile, assets: pairs, cases: results };
    } finally {
        try { await browser?.close(); }
        finally { await Promise.all([app.close(), source?.close()]); }
    }
}
