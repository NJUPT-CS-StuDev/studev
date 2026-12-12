// Measure the built page, not the dev server or the fixture renderer.
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const out = resolve(process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-production');
const dist = resolve('dist');
await mkdir(out, { recursive: true });
const server = await serveWorld(dist, join(dist, 'edgeone.json'));
const policies = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'document-isolation-policy': 'isolate-and-require-corp',
};
const exclusiveAssets = server.files.filter(({ path }) => path.startsWith('/world/next/'));
const runtimeManifest = JSON.parse(await readFile(join(dist, 'world/next/assets/manifest.json'), 'utf8'));
for (const ref of [runtimeManifest.context, ...runtimeManifest.chunks, ...runtimeManifest.models]) {
  const bytes = await readFile(join(dist, 'world/next/assets', ref.file));
  assert.equal(bytes.byteLength, ref.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
}

for (const path of ['/world/', '/world/runtime/', '/world/release.json', '/world/next/', '/world/next/probe/']) {
  const r = await fetch(server.origin + path);
  assert.equal(r.status, 200);
  const body = await r.text();
  for (const [key, value] of Object.entries(policies)) assert.equal(r.headers.get(key), path.startsWith('/world/next/') ? null : value);
  if (path.startsWith('/world/next/')) assert.match(body, /<meta name="robots" content="noindex">/);
}
async function verifyHidden(folder) {
  for (const entry of await readdir(folder, { withFileTypes:true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory() && path !== join(dist, 'world', 'next')) await verifyHidden(path);
    else if (entry.isFile() && /\.(?:xml|html)$/.test(path)) {
      const html = await readFile(path, 'utf8');
      assert.doesNotMatch(html, /href="(?:https:\/\/studev\.cn)?\/world\/next(?:[/"?#])|<loc>[^<]*\/world\/next(?:[/<])/,
        'Unexpected public navigation or sitemap link: ' + path);
    }
  }
}
await verifyHidden(dist);
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];
const browser = await chromium.launch({ executablePath:process.env.CHROME_BIN, headless:true, args });
const measured = [];
const localPath = path => decodeURIComponent(path.endsWith('/') ? path + 'index.html' : path);
const payloadPaths = new Set(exclusiveAssets.map(it => localPath(it.path)));
try {
  for (let trial = 1; trial <= 3; trial++) {
    const offset = server.transfers.length;
    const context = await browser.newContext({ viewport:{width:960,height:760}, serviceWorkers:'block' });
    const page = await context.newPage();
    await page.route('**/*', route => route.request().url().startsWith(server.origin + '/')
      ? route.continue() : route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(server.origin + '/world/next/', { waitUntil:'domcontentloaded' });
    assert.equal(response?.status(),200);
    const actualBackend = await page.locator('[data-world-next][data-backend]').getAttribute('data-backend', { timeout:30000 });
    const start = await page.locator('[data-world-next]').evaluate(node => node.dataset.eye?.split(',').map(Number));
    assert.ok(start?.length === 3);
    await page.locator('[data-world-next] canvas').focus();
    await page.keyboard.down('w');
    try {
      await page.waitForFunction(([x,,z]) => {
        const eye = document.querySelector('[data-world-next]')?.dataset.eye?.split(',').map(Number);
        return eye && Math.hypot(eye[0] - x, eye[2] - z) >= 0.05;
      }, start, { timeout:15000 });
    } finally {
      await page.keyboard.up('w');
    }
    const stamp = await page.evaluate(() => ({ when:performance.now(), epoch:performance.timeOrigin }));
    const fetched = server.transfers.slice(offset).filter(row => row.status === 200 && row.finishedAt <= stamp.when + stamp.epoch);
    for (const entry of fetched) payloadPaths.add(localPath(entry.path));
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => crossOriginIsolated), false);
    await page.locator('[data-world-next] canvas').screenshot({ path:join(out, 'trial-' + trial + '.png') });
    measured.push({ trial, backend:actualBackend, firstWalkMs:Math.round(stamp.when),
      firstViewBodyBytes:fetched.reduce((sum,r) => sum + r.bytes,0), requests:fetched.length });
    await context.close();
  }
  let footprint = 0;
  for (const path of payloadPaths) {
    const local = join(dist, path);
    footprint += (await stat(local)).size;
  }
  console.log(JSON.stringify({ measured, previewStaticFiles:exclusiveAssets.length,
    previewStaticBodyBytes:exclusiveAssets.reduce((sum,file)=>sum+file.bytes,0),
    installedPreviewAndObservedDependenciesBytes:footprint, identity:true, localOnly:true }));
} finally {
  await browser.close();
  await server.close();
}
