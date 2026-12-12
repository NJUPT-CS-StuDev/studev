import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname), 'Use a local QA fixture');
const dir = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-stream-walk';
const backend = process.env.WORLD_NEXT_BACKEND ?? 'webgl2';
assert.ok(['webgl2', 'webgpu'].includes(backend));
const assetBase = '/world/next/assets/';
const target = 'library-sw.glb';
const expectedManifest = '083e2f1265cb01f91211fed63a8051cd0870a3870af0489c0ff9edf32fca45c1';
const threshold = 52;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestBytes = Buffer.from(await (await fetch(new URL(assetBase + 'manifest.json', origin))).arrayBuffer());
assert.equal(hash(manifestBytes), expectedManifest);
const manifest = JSON.parse(manifestBytes);
const ref = manifest.models.find(model => model.file === target);
const [west,north,east,south] = ref.bounds;
const distance = ([x,,z]) => Math.hypot(Math.max(west-x, 0, x-east), Math.max(north-z, 0, z-south));
assert.ok(distance(manifest.cameras.seam.position) > threshold);
assert.ok(!ref.cameras?.includes('seam'));
await mkdir(dir, { recursive:true });
const browser = await chromium.launch({
  executablePath:process.env.CHROME_BIN,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader',
    ...(backend === 'webgpu' ? ['--enable-unsafe-webgpu'] : [])],
  headless:true,
});

async function run(release) {
  const mode = release ? 'released' : 'held';
  const folder = join(dir, mode);
  await mkdir(folder, { recursive:true });
  const ctx = await browser.newContext({ viewport:{ width:960,height:760 }, serviceWorkers:'block' });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const clock = () => page.evaluate(() => performance.timeOrigin + performance.now());
  let decide;
  const gate = new Promise(resolve => { decide = resolve; });
  const frames = [], assets = [], failures = [], errors = [], writes = [];
  let request, response, completed, targetResponse;
  page.on('pageerror', err => errors.push(err.message));
  page.on('requestfailed', req => {
    if (new URL(req.url()).pathname.startsWith(assetBase)) failures.push([req.url(),req.failure()?.errorText]);
  });
  page.on('response', async resp => {
    if (new URL(resp.url()).pathname === assetBase+target) {
      response = { epochMs:Date.now(), status:resp.status() };
      targetResponse = resp;
    }
  });
  page.on('requestfinished', req => {
    if (new URL(req.url()).pathname === assetBase+target) completed = Date.now();
  });
  await page.addInitScript(() => {
    const samples = [];
    window.__streamWalk = samples;
    let previous = '';
    const sample = () => {
      const node = document.querySelector('[data-world-next]');
      const value = node?.dataset.eye;
      const blocks = node?.dataset.blocks;
      const next = value + '|' + blocks;
      if (value && blocks && next !== previous) {
        samples.push({ epochMs:performance.timeOrigin + performance.now(),
          eye:value.split(',').map(Number), ...JSON.parse(blocks) });
        previous = next;
      }
      requestAnimationFrame(sample);
    };
    const observer = new MutationObserver(() => {
      const node = document.querySelector('[data-world-next]');
      if (node?.dataset.eye && node.dataset.blocks) {
        const blocks = JSON.parse(node.dataset.blocks);
        if (blocks.loaded > 0 && !window.__streamWalkAttach) {
          window.__streamWalkAttach = { epochMs:performance.timeOrigin + performance.now(),
            eye:node.dataset.eye.split(',').map(Number), ...blocks };
        }
      }
    });
    observer.observe(document, { subtree:true, attributes:true, attributeFilter:['data-blocks'] });
    requestAnimationFrame(sample);
  });
  await page.route('**/world/next/assets/**', async route => {
    const file = new URL(route.request().url()).pathname.slice(assetBase.length);
    assets.push(file);
    if (file === target) {
      const start = route.request().timing().startTime;
      request = { epochMs:start > 0 ? start : null, interceptedEpochMs:Date.now() };
      const allow = await gate;
      if (!allow) return route.abort('aborted').catch(() => {});
    }
    return route.continue();
  });

  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    const file = `frame-${String(frames.length).padStart(4,'0')}.png`;
    frames.push({ file, epochMs: metadata.timestamp * 1000, meta:metadata });
    writes.push(writeFile(join(folder,file),Buffer.from(data,'base64')));
  });
  try {
    await page.goto(new URL(`/world/next/?backend=${backend}&camera=seam`, origin).href,
      { waitUntil:'domcontentloaded' });
    const root = page.locator('[data-world-next]');
    const canvas = root.locator('canvas');
    await page.locator(`[data-backend=${backend}]`).waitFor({ timeout:45000 });
    const canvasBox = await canvas.boundingBox();
    assert.ok(canvasBox?.height > 250);
    await canvas.focus();
    const latest = () => page.evaluate(() => window.__streamWalk.at(-1));
    const start = await latest();
    assert.ok(start.eye[2] > 190 && start.eye[2] < 192);
    assert.equal(start.loaded,0);
    assert.ok(!assets.includes(target));
    const at = async (z) => {
      await page.waitForFunction(z => window.__streamWalk.at(-1)?.eye[2] >= z, z, {timeout:45000});
      return latest();
    };
    const down = await clock();
    await page.keyboard.down('w');
    let traceStart, releaseAt = null, finish, up;
    try {
      await at(214);
      await cdp.send('Page.startScreencast',{ format:'png', maxWidth:960, maxHeight:760, everyNthFrame:1 });
      traceStart = await latest();
      if (release) {
        // The native stream requests the real GLB at z≈216.85. Hold only its
        // network dispatch until z=219, not the renderer or the ground.
        releaseAt = await at(219);
        assert.ok(request && !response && releaseAt.loaded === 0);
        decide(true);
      }
      finish = await at(227);
      up = await clock();
    } finally {
      await page.keyboard.up('w');
      await cdp.send('Page.stopScreencast');
    }
    if (!release) assert.equal(finish.loaded,0);
    const { trace, attach } = await page.evaluate(() => ({
      trace:window.__streamWalk, attach:window.__streamWalkAttach ?? null,
    }));
    assert.equal(assets.filter(f=>f === target).length, 1);
    assert.equal(assets.filter(f=>f === manifest.context.file).length, 1);
    assert.equal(new Set(assets).size, assets.length);
    assert.deepEqual(assets.filter(f=>f.startsWith('blocks/') || f.endsWith('.glb')), [target]);
    assert.ok(frames.length >= 10 && frames.every(f=>Number.isFinite(f.epochMs)));
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    assert.ok(request && request.interceptedEpochMs > down && request.interceptedEpochMs < up);
    const requestPose = trace.find(sample => sample.pending === 1);
    const preRequestPose = trace[trace.indexOf(requestPose)-1];
    assert.ok(distance(preRequestPose.eye) > threshold && distance(requestPose.eye) <= threshold);
    if (release) {
      assert.equal(response?.status,200);
      assert.ok(completed && attach?.loaded === 1 && attach.epochMs < up);
      assert.ok(attach.eye[2] > releaseAt.eye[2] && finish.eye[2] > attach.eye[2] + 1);
      assert.equal(hash(await targetResponse.body()), ref.sha256);
    } else {
      assert.equal(attach,null);
      assert.equal(response,undefined);
    }
    const largestVerticalStepM = Math.max(...trace.slice(1).map((p,i)=>Math.abs(p.eye[1]-trace[i].eye[1])));
    assert.ok(largestVerticalStepM < 0.20, `Unexpected eye-height jump: ${largestVerticalStepM} m`);
    assert.ok(trace.slice(1).every((p,i)=>p.eye[2] >= trace[i].eye[2] - 0.02), 'Unexpected return or reverse');
    await Promise.all(writes);
    const result = { browser:browser.version(), backend, mode, canvasBox, manifestSha256:expectedManifest,
      target:ref, walkRadiusM:threshold, assetRequests:assets, request, preRequestPose, requestPose, response, completed,
      traceStart, releaseAt, attach, start, finish, largestVerticalStepM, keyDownEpochMs:down, keyUpEpochMs:up, trace, frames };
    await writeFile(join(folder,'trace.json'), JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({ mode,start,releaseAt,attach,finish,frames:frames.length,request,response }));
  } finally {
    if (!frames.length) console.error("Walk stalled", await page.evaluate(() => window.__streamWalk?.slice(-4)).catch(() => null), errors);
    decide(false);
    await Promise.allSettled(writes);
    await ctx.close();
  }
}
try {
  await run(false);
  await run(true);
} finally {
  await browser.close();
}
