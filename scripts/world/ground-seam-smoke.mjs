import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-ground-smoke';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], headless: true });
try {
  const page = await browser.newPage({ viewport:{ width:960, height:760 } });
  const requests = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let resume = () => {};
  const hold = new Promise(resolve => { resume = resolve; });
  let delayed = 0;
  await page.route('**/world/next/assets/**', async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path.includes('/blocks/') || path.endsWith('.glb')) {
      delayed++;
      await hold;
    }
    await route.continue();
  });
  await page.goto(new URL('/world/next/?backend=webgl2&camera=seam', origin).href, { waitUntil:'domcontentloaded' });
  const root = page.locator('[data-world-next]');
  const canvas = root.locator('canvas');
  await page.locator('[data-backend=webgl2]').waitFor({ timeout:45000 });
  const read = async () => (await root.getAttribute('data-eye')).split(',').map(Number);
  const start = await read();
  assert.ok(start[2] > 190 && start[2] < 192, 'Start on the mapped northern approach');
  await root.locator('[data-mode=overview]').click();
  await page.waitForFunction(() => {
    const n = document.querySelector('[data-world-next]');
    const status = JSON.parse(n?.dataset.blocks || '{"loaded":-1,"pending":0}');
    return status.loaded === 0 && status.pending > 0;
  });
  await canvas.screenshot({ path:join(out, 'overhead-before-detail.png') });
  assert.ok(delayed > 0, 'Actually withhold a requested detail payload');
  const overview = await read();
  assert.ok(Math.hypot(...overview.map((n,i) => n - start[i])) < .03);
  // Keep the requests delayed during both crossings. Ground and physical support
  // share one welded mesh and never depend on appearance payloads.
  await root.locator('[data-mode=walk]').click();
  await canvas.focus();
  const drive = async (key, predicate) => {
    await page.keyboard.down(key);
    try { await page.waitForFunction(predicate, null, { timeout:35000 }); }
    finally { await page.keyboard.up(key); }
    return read();
  };
  const south = await drive('w', () => Number(document.querySelector('[data-world-next]')?.dataset.eye?.split(',')[2]) > 193);
  const north = await drive('s', () => Number(document.querySelector('[data-world-next]')?.dataset.eye?.split(',')[2]) < 191.4);
  assert.ok(Math.abs(north[1]-start[1]) < .3 && Math.abs(south[1]-start[1]) < .3, JSON.stringify({ start, south, north }));
  resume();
  await page.waitForFunction(() => {
    const status = JSON.parse(document.querySelector('[data-world-next]')?.dataset.blocks || '{}');
    return status.loaded >= 1;
  });
  await root.locator('[data-mode=overview]').click();
  await canvas.screenshot({ path:join(out, 'overhead-after-detail.png') });
  assert.equal(requests.filter(path => path.endsWith('/ground.json')).length, 1);
  assert.equal(new Set(requests).size, requests.length);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ start, south, north, delayed, groundDownloads:1, duplicateAssetRequests:0 }));
} finally {
  await browser.close();
}
