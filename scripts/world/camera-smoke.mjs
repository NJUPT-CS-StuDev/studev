import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
const chromiumPath = process.env.CHROME_BIN;
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-camera-smoke';
await mkdir(out, { recursive: true });

for (const [backend, mobile] of [['webgl2', false], ['webgpu', false], ['webgl2', true]]) {
  const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  if (backend === 'webgpu') args.push('--enable-unsafe-webgpu', '--use-vulkan=swiftshader', '--enable-features=Vulkan');
  const browser = await chromium.launch({ executablePath: chromiumPath, headless: true, args });
  try {
    const name = backend + (mobile ? '-touch' : '');
    const page = await browser.newPage(mobile
      ? { viewport: { width: 411, height: 740 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 960, height: 760 } });
    await page.route('**/*', route => route.request().url().startsWith(origin.origin + '/')
      ? route.continue() : route.abort());
    const assets = [], errors = [], failures = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/world/next/assets/')) assets.push(request.url());
    });
    page.on('response', response => {
      if (response.status() >= 400 && response.url().startsWith(origin.origin + '/world/next/')) failures.push(response.url());
    });
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(new URL('/world/next/?backend=' + backend, origin).href, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200);
    for (const name of ['cross-origin-opener-policy', 'cross-origin-embedder-policy', 'document-isolation-policy']) {
      assert.equal(response?.headers()[name], undefined);
    }
    await page.locator('[data-backend="' + backend + '"]').waitFor({ timeout: 45000 });
    assert.equal(await page.evaluate(() => crossOriginIsolated), false);
    const root = page.locator('[data-world-next]');
    const canvas = root.locator('canvas');
    const eye = async () => (await root.getAttribute('data-eye')).split(',').map(Number);
    const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
    const start = await eye();
    if (mobile) {
      const button = page.locator('[data-key=w]');
      assert.equal(await button.isVisible(), true);
      // Emulate a continuous touch, not a click or programmatic keypress.
      const box = await button.boundingBox();
      assert.ok(box);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await page.waitForTimeout(2400);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await canvas.focus();
      await page.keyboard.down('w');
      await page.waitForTimeout(2400);
      await page.keyboard.up('w');
    }
    const moved = await eye();
    assert.ok(Math.hypot(start[0] - moved[0], start[2] - moved[2]) > 0.25, JSON.stringify({ start, moved }));
    await canvas.screenshot({ path: join(out, name + '-walk.png') });
    const before = await eye();
    const baseRequests = () => assets.filter(url => /\/(?:manifest|ground)\.json$/.test(url)).length;
    const requests = baseRequests();
    await page.locator('[data-mode=overview]').click();
    assert.equal(await root.getAttribute('data-view-mode'), 'overview');
    const fixed = await eye();
    assert.ok(distance(before, fixed) < 0.03);
    await page.keyboard.press('w');
    await canvas.screenshot({ path: join(out, name + '-overview.png') });
    assert.deepEqual(await eye(), fixed);
    await page.locator('[data-mode=walk]').click();
    assert.equal(await root.getAttribute('data-view-mode'), 'walk');
    await canvas.screenshot({ path: join(out, name + '-return.png') });
    assert.ok(distance(await eye(), fixed) < 0.03);
    assert.equal(baseRequests(), requests);
    assert.equal(new Set(assets).size, assets.length);
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    console.log(JSON.stringify({ backend, mobile, start, moved, fixed, returned: await eye(), baseRequests:requests, duplicateAssetRequests:0 }));
  } finally {
    await browser.close();
  }
}
