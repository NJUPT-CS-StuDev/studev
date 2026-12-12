import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { serveWorld } from './world-origin.mjs';

const dir = await mkdtemp(join(tmpdir(), 'world-next-smoke-'));
try {
  const route = join(dir, 'world', 'next');
  await mkdir(route, { recursive: true });
  await writeFile(join(route, 'index.html'), '<!doctype html><body style="margin:0"><script type="module" src="./probe.js"></script>');
  await mkdir(join(dir, 'world', 'runtime'), { recursive: true });
  await writeFile(join(dir, 'world', 'index.html'), '<!doctype html><title>world</title>');
  await writeFile(join(dir, 'world', 'runtime', 'index.html'), '<!doctype html><title>runtime</title>');
  await build({ entryPoints: ['scripts/smoke/world-next-fixture.ts'], bundle: true, format: 'esm', outfile: join(route, 'probe.js') });
  const server = await serveWorld(dir, 'edgeone.json');
  try {
    for (const path of ['/world/', '/world/runtime/']) {
      const response = await fetch(server.origin + path);
      await response.text();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
      assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
      assert.equal(response.headers.get('Document-Isolation-Policy'), 'isolate-and-require-corp');
    }
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu',
        '--use-webgpu-adapter=swiftshader', '--disable-dev-shm-usage'],
    });
    try {
      for (const [suffix, backend] of [['?webgl', 'webgl2'], ['', 'webgpu'], ['?fallback', 'webgl2']]) {
        const page = await browser.newPage({ viewport: { width: 160, height: 160 } });
        if (suffix === '?fallback') await page.addInitScript(() => {
          Object.defineProperty(navigator, 'gpu', { value: undefined });
        });
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        const response = await page.goto(`${server.origin}/world/next/${suffix}`);
        for (const name of ['cross-origin-opener-policy', 'cross-origin-embedder-policy', 'document-isolation-policy']) {
          assert.equal(response.headers()[name], undefined, name);
        }
        await page.waitForFunction(() => document.body.dataset.result, undefined, { timeout: 30000 });
        const body = await page.locator('body').evaluate(element => ({ ...element.dataset }));
        assert.equal(body.result, 'ok');
        assert.equal(body.backend, backend);
        assert.deepEqual(errors, []);
        let orange = Number(body.foreground);
        if (backend === 'webgl2') {
          const canvas = await page.locator('canvas').screenshot();
          const pixels = await sharp(canvas).removeAlpha().raw().toBuffer();
          orange = 0;
          for (let i = 0; i < pixels.length; i += 3) {
            if (pixels[i] > pixels[i + 2] + 32) orange++;
          }
        }
        assert.ok(orange > 250, `visible geometry (${orange} foreground pixels)`);
        console.log(JSON.stringify({ scenario: suffix || 'webgpu-offscreen', backend, supportHeightM: Number(body.height), foregroundPixels: orange,
          crossOriginIsolated: await page.evaluate(() => crossOriginIsolated) }));
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await server.close(); }
} finally { await rm(dir, { recursive: true, force: true }); }
