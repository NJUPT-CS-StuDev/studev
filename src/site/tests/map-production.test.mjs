import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { assertRendererAsset, listenStatic, observeGeometryWorkers, publishedPairs, scoreFrame, smokeProductionMap } from '../../../scripts/smoke/map-production.mjs';

test('the production map rejects HTML/missing renderer assets and flat or tiny-corner frames', async () => {
    const root = await mkdtemp(join(tmpdir(), 'studev-static-map-'));
    try {
        await mkdir(join(root, 'map'));
        await writeFile(join(root, 'map/index.html'), '<!doctype html><canvas class="twin"></canvas>');
        const http = await listenStatic(root);
        try {
            assert.equal((await fetch(http.origin + '/map/')).status, 200);
            assert.equal((await fetch(http.origin + '/_astro/pkg/webgpu-only/twinview.js')).status, 404);
        } finally { await http.close(); }
        const html = Buffer.from('<!doctype html><html></html>');
        assert.throws(() => assertRendererAsset({ status: 404, type: 'text/javascript', body: html }, 'JS', '/renderer.js'), /HTTP status/);
        assert.throws(() => assertRendererAsset({ status: 200, type: 'text/html', body: html }, 'JS', '/renderer.js'), /JavaScript MIME/);
        assert.throws(() => assertRendererAsset({ status: 200, type: 'application/wasm', body: html }, 'WASM', '/renderer.wasm'), /not WASM/);
        const pixels = Buffer.alloc(120 * 80 * 3);
        assert.equal(scoreFrame(pixels, 120, 80).accepted, false);
        for (let n = 0; n < 99; n++) pixels[n] = 8 * (n % 32);
        assert.equal(scoreFrame(pixels, 120, 80).accepted, false);
        // A color gradient alone is not evidence of campus geometry.
        for (let y = 0; y < 80; y++) for (let x = 0; x < 120; x++) {
            const i = 3 * (y * 120 + x);
            pixels[i] = 2 * x; pixels[i + 1] = 3 * y; pixels[i + 2] = x + y;
        }
        assert.equal(scoreFrame(pixels, 120, 80).detailRegions, 0);
        assert.equal(scoreFrame(pixels, 120, 80).accepted, false);
    } finally { await rm(root, { recursive: true, force: true }); }
});

test('the gate will not accept a working preferred renderer if the deployed fallback module is missing', async () => {
    const dist = await mkdtemp(join(tmpdir(), 'studev-renderer-pairs-'));
    const assets = join(dist, '_astro');
    try {
        await mkdir(assets);
        const digests = {};
        for (const mode of ['preferred', 'fallback']) {
            const name = mode.charCodeAt(0);
            const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0, 2, 1, name]); // WASM v1, one named custom section
            digests[mode] = createHash('sha256').update(wasm).digest('hex');
            await writeFile(join(assets, mode + '.wasm'), wasm);
            if (mode === 'fallback') {
                await writeFile(join(assets, 'alias.wasm'), wasm);
                await writeFile(join(assets, 'bake-dual.worker.fixture.js'), 'self.init=()=>WebAssembly.instantiateStreaming(fetch("./alias.wasm"));' + ' '.repeat(512));
            }
            await writeFile(join(assets, mode + '.js'), 'export const load=()=>WebAssembly.instantiateStreaming(fetch("./' + mode + '.wasm"));' + ' '.repeat(512));
        }
        const http = await listenStatic(dist);
        try {
            const valid = await publishedPairs(dist, http.origin, digests);
            assert.equal(valid.fallback.sha256, digests.fallback);
            assert.deepEqual(valid.fallback.wasmAliases, ['/_astro/alias.wasm']);
            await rm(join(assets, 'fallback.js'));
            await assert.rejects(publishedPairs(dist, http.origin, digests), /compiled fallback JS module/);
        } finally { await http.close(); }
    } finally { await rm(dist, { recursive: true, force: true }); }
});


function workerProbe(variant = 'webgpu-only') {
    class NativeWorker extends EventTarget {
        lastPost;
        postMessage(...args) {
            this.lastPost = args;
        }
        receive(data) { this.dispatchEvent(new MessageEvent('message', { data })); }
    }
    const window = { Worker: NativeWorker };
    runInNewContext('(' + observeGeometryWorkers.toString() + ')()', {
        window, location: { href: 'http://127.0.0.1/map/' }, URL, WebAssembly, Uint8Array,
    });
    const worker = new window.Worker('/_astro/bake-' + variant + '.worker-K8MQ.js', { type: 'module' });
    const [record] = window.__mapProductionDetail;
    const bind = () => {
        worker.postMessage({ kind: 'bind', module: new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)) });
        worker.receive({ kind: 'bound' });
    };
    const send = (kind, extra = {}) => {
        const message = { kind, bytes: Uint8Array.of(1, 2, 3, 4), ...extra };
        const transfers = [message.bytes.buffer];
        worker.postMessage(message, transfers);
        assert.strictEqual(worker.lastPost[0], message);
        assert.strictEqual(worker.lastPost[1], transfers);
    };
    const eager = () => {
        send('eager', { raw: '{}' });
        worker.receive(eagerPacket());
    };
    const palette = () => { send('palette'); worker.receive({ kind: 'palette' }); };
    return { worker, record, bind, send, eager, palette };
}

function eagerPacket() {
    const h = { abi: 1, world: { lengths: [8, 4, 0, 0, 0] }, lamps: { lengths: [8, 4, 0, 0, 0] },
        lamp_size: [2, 2], terrain_lengths: [16, 4], dry_bytes: 0 };
    const sizes = [...h.world.lengths, ...h.lamps.lengths.slice(0, 2), 4, ...h.terrain_lengths, h.dry_bytes];
    return { kind: 'eager', header: JSON.stringify(h), fields: sizes.map(n => new Uint8Array(n)),
        strides: new Uint32Array([8, 4, 8, 4, 4, 8, 4, 1, 8, 4, 4]) };
}

function detailPacket(id, sizes = [8, 4, 0, 0, 0]) {
    return { kind: 'detail', id, header: JSON.stringify({ lengths: sizes }),
        fields: sizes.map(n => new Uint8Array(n)), strides: new Uint32Array([8, 4, 8, 4, 4]) };
}

test('observes both geometry variants transparently, and counts only matched nonempty detail installs', () => {
    for (const variant of ['webgpu-only', 'dual']) {
        const p = workerProbe(variant);
        p.bind(); p.eager(); p.palette(); p.send('run', { ids: [4, 5] });
        p.worker.receive(detailPacket(4, [0, 0, 0, 0, 0]));
        p.worker.receive(detailPacket(5));
        assert.equal(p.record.installed, 0, 'prepared is not installed');
        p.worker.postMessage({ kind: 'ack', id: 4 });
        assert.equal(p.record.installed, 1);
        assert.equal(p.record.installedGeometry, 0, 'metadata does not prove a geometry upload');
        p.worker.postMessage({ kind: 'ack', id: 5 });
        assert.deepEqual([
            p.record.variant, p.record.module, p.record.bound, p.record.eagerFields, p.record.eagerInput,
            p.record.eagerBytes, p.record.palette, p.record.paletteInput, p.record.prepared,
            p.record.installed, p.record.installedGeometry, p.record.error,
        ], [variant, true, true, 11, 4, 48, true, 4, 2, 2, 1, '']);
    }
});

test('follows the streamed residency protocol: view order, held gestures, skipped and re-requested evicted tiles', () => {
    const p = workerProbe('dual');
    p.bind(); p.eager(); p.palette(); p.send('run', { ids: [4, 5, 6] });
    p.worker.postMessage({ kind: 'view', ids: [6, 4] });
    p.worker.postMessage({ kind: 'hold', value: true });
    p.worker.postMessage({ kind: 'hold', value: false });
    p.worker.receive({ kind: 'skipped', ids: [5] });
    p.worker.receive(detailPacket(6));
    p.worker.postMessage({ kind: 'ack', id: 6 });
    p.send('run', { ids: [5, 6] });
    p.worker.receive(detailPacket(6));
    p.worker.postMessage({ kind: 'ack', id: 6 });
    assert.deepEqual([p.record.prepared, p.record.installed, p.record.installedGeometry, p.record.error], [2, 2, 2, '']);
    const pending = workerProbe('dual');
    pending.bind(); pending.eager(); pending.palette(); pending.send('run', { ids: [4] }); pending.send('run', { ids: [4] });
    assert.match(pending.record.error, /request run while streaming/, 'a pending tile is not requested twice');
    const stray = workerProbe('dual');
    stray.bind(); stray.eager(); stray.palette(); stray.send('run', { ids: [4] });
    stray.worker.receive({ kind: 'skipped', ids: [7] });
    assert.match(stray.record.error, /response skipped while streaming/, 'only requested tiles are skipped');
});

test('rejects skipped handshake states, the old ready reply, and malformed eager packets', () => {
    const legacy = workerProbe();
    legacy.worker.receive({ ready: true });
    assert.match(legacy.record.error, /response undefined while new/);
    const premature = workerProbe();
    premature.bind();
    premature.send('palette');
    assert.match(premature.record.error, /request palette while bound/);
    for (const type of ['partial', 'wrong-abi', 'truncated-field', 'unaligned']) {
        const p = workerProbe();
        p.bind(); p.send('eager', { raw: '{}' });
        const packet = eagerPacket();
        if (type === 'partial') packet.fields.pop();
        if (type === 'wrong-abi') packet.header = JSON.stringify({ lengths: packet.fields.map(b => b.length) });
        if (type === 'truncated-field') packet.fields[0] = new Uint8Array(0);
        if (type === 'unaligned') packet.strides[0] = 3;
        p.worker.receive(packet);
        assert.match(p.record.error, /Invalid prepared eager packet/, type);
        assert.equal(p.record.eagerFields, 0);
    }
});

test('rejects unrequested details, unmatched install acknowledgements, and worker errors', () => {
    const stream = () => { const p = workerProbe(); p.bind(); p.eager(); p.palette(); p.send('run', { ids: [5] }); return p; };
    const unrequested = stream();
    unrequested.worker.receive(detailPacket(4));
    assert.match(unrequested.record.error, /response detail while streaming/);
    const unmatched = stream();
    unmatched.worker.receive(detailPacket(5));
    unmatched.worker.postMessage({ kind: 'ack', id: 4 });
    assert.match(unmatched.record.error, /request ack while streaming/);
    assert.equal(unmatched.record.installedGeometry, 0);
    const workerError = stream();
    workerError.worker.receive({ kind: 'error', error: 'damaged packet' });
    assert.equal(workerError.record.error, 'damaged packet');
});

test('the production /map/ serves both real renderer pairs and renders the mandated backend paths', { timeout: 600_000 }, async () => {
    const { profile, assets, cases } = await smokeProductionMap(resolve('.'));
    console.log('Published map assets:', JSON.stringify(assets));
    for (const pass of cases) console.log('Production map (' + profile + '):', JSON.stringify(pass));
});
