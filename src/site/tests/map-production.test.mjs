import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { assertRendererAsset, listenStatic, publishedPairs, scoreFrame, smokeProductionMap } from '../../../scripts/smoke/map-production.mjs';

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

test('the production /map/ serves both real renderer pairs and renders the mandated backend paths', { timeout: 200_000 }, async () => {
    const { profile, assets, cases } = await smokeProductionMap(resolve('.'));
    console.log('Published map assets:', JSON.stringify(assets));
    for (const pass of cases) console.log('Production map (' + profile + '):', JSON.stringify(pass));
});
