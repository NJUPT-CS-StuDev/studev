import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname), 'Use a local QA fixture');
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-unthrottled';
const backend = process.env.WORLD_NEXT_BACKEND ?? 'webgl2';
assert.ok(['webgpu','webgl2'].includes(backend));
const assetRoot = '/world/next/assets/';
const fixtureSha = '083e2f1265cb01f91211fed63a8051cd0870a3870af0489c0ff9edf32fca45c1';
const manifestResponse = await fetch(new URL(assetRoot + 'manifest.json', origin));
assert.equal(manifestResponse.status, 200);
const manifestBytes = Buffer.from(await manifestResponse.arrayBuffer());
assert.equal(createHash('sha256').update(manifestBytes).digest('hex'),fixtureSha);
const manifest = JSON.parse(manifestBytes);
const distance = ([x,,z],[w,n,e,s]) => Math.hypot(Math.max(w-x,0,x-e),Math.max(n-z,0,z-s));
function nearby(camera) {
  const spawn = manifest.cameras[camera].position;
  const models = manifest.models.filter(m=>m.cameras?.includes(camera));
  const stream = [...manifest.chunks,...manifest.models.filter(m=>!models.includes(m))]
    .filter(b=>distance(spawn,b.bounds) <= 52);
  return { stream:stream.map(b=>b.file), files:[manifest.context.file,...models.map(m=>m.file),...stream.map(b=>b.file)] };
}
assert.deepEqual(nearby('W1').stream.slice().sort(),['blocks/3_7.json','blocks/4_8.json']);
assert.deepEqual(nearby('seam').files,['ground.json']);
const browser = await chromium.launch({
  executablePath:process.env.CHROME_BIN, headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ...(backend === 'webgpu' ? ['--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan'] : [])],
});

async function run(camera) {
  const folder = join(out,backend,camera);
  await mkdir(folder,{recursive:true});
  const context = await browser.newContext({ viewport:{width:960,height:760}, serviceWorkers:'block' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const required = nearby(camera);
  const frames = [], writes = [], errors = [], requests = [], bad = [], input = {};
  const manifestRequest = assetRoot + 'manifest.json';
  const target = assetRoot + 'library-sw.glb';
  const urls = req => new URL(req.url());
  const clock = () => page.evaluate(()=>performance.timeOrigin + performance.now());
  const isLocal = req => urls(req).origin === origin.origin;
  page.on('request',req=>{
    if (isLocal(req)) requests.push(urls(req).pathname);
  });
  page.on('response',res=>{
    if (isLocal(res.request()) && res.status() !== 200) bad.push([res.url(),res.status()]);
  });
  page.on('requestfailed',req=>{
    if (isLocal(req)) bad.push([req.url(),req.failure()?.errorText]);
  });
  page.on('pageerror',e=>errors.push(e.message));
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
  cdp.on('Page.screencastFrame',({data,metadata,sessionId})=>{
    void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    const file = `frame-${String(frames.length).padStart(4,'0')}.png`;
    frames.push({file,epochMs:metadata.timestamp*1000,scrollOffsetY:metadata.scrollOffsetY});
    writes.push(writeFile(join(folder,file),Buffer.from(data,'base64')));
  });
  await page.addInitScript(({streamCount})=>{
    performance.setResourceTimingBufferSize(2048);
    const trace = [];
    let previous = '';
    window.__walk = {trace};
    const obs = new MutationObserver(()=>{
      const root = document.querySelector('[data-world-next]');
      if (!root?.dataset.eye || !root.dataset.blocks) return;
      const value = root.dataset.eye + '|' + root.dataset.blocks;
      if (previous === value) return;
      previous = value;
      const sample = { at:performance.now(),eye:root.dataset.eye.split(',').map(Number),
        ...JSON.parse(root.dataset.blocks) };
      trace.push(sample);
      const result = window.__walk;
      result.start ??= sample;
      if (!result.firstMovement &&
        Math.hypot(sample.eye[0]-result.start.eye[0],sample.eye[2]-result.start.eye[2]) >= 0.05) {
        result.firstMovement = sample;
      }
      if (!result.nearbyReady && sample.loaded === streamCount && sample.pending === 0 && sample.failed === 0) {
        result.nearbyReady = sample;
      }
      if (!result.attach && sample.loaded > 0) result.attach = sample;
    });
    obs.observe(document,{subtree:true,attributes:true,attributeFilter:['data-eye','data-blocks']});
  },{streamCount:required.stream.length});
  const startCast = () => cdp.send('Page.startScreencast',{format:'png',maxWidth:960,maxHeight:760,everyNthFrame:1});
  let casting = false;
  try {
    if (camera === 'W1') {
      await startCast();
      casting = true;
    }
    const response = await page.goto(new URL(`/world/next/?backend=${backend}&camera=${camera}`,origin).href,
      {waitUntil:'domcontentloaded'});
    assert.equal(response.status(),200);
    const root = page.locator('[data-world-next]');
    const canvas = root.locator('canvas');
    await page.locator(`[data-backend=${backend}]`).waitFor({timeout:45000});
    const box = await canvas.boundingBox();
    assert.ok(box?.height > 250);
    await canvas.evaluate(c=>c.focus({preventScroll:true}));
    const get = () => page.evaluate(()=>window.__walk);
    assert.ok((await get()).start);
    input.down = await clock();
    await page.keyboard.down('w');
    try {
      if (camera === 'W1') {
        await page.waitForFunction(()=>window.__walk?.firstMovement,null,{timeout:12000});
      } else {
        await page.waitForFunction(()=>window.__walk?.trace.at(-1)?.eye[2] >= 211,null,{timeout:65000});
        await startCast();
        casting = true;
        await page.waitForFunction(()=>window.__walk?.trace.at(-1)?.eye[2] >= 227,null,{timeout:65000});
      }
      input.up = await clock();
    } finally {
      await page.keyboard.up('w');
    }
    await page.waitForFunction(()=>window.__walk?.nearbyReady,null,{timeout:20000});
    if (camera === 'W1') await page.waitForTimeout(1200);
    if (casting) {
      await cdp.send('Page.stopScreencast');
      casting = false;
    }
    await Promise.all(writes);
    const data = await page.evaluate(() => ({
      timeOrigin:performance.timeOrigin,
      ...window.__walk,
      resources:[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')]
        .filter(e=>new URL(e.name).origin === location.origin)
        .map(e=>({path:new URL(e.name).pathname,responseStatus:e.responseStatus,
          startMs:e.startTime,endMs:e.responseEnd,encoded:e.encodedBodySize,decoded:e.decodedBodySize,
          transfer:e.transferSize})),
    }));
    const resource = f => data.resources.find(r=>r.path===f);
    const fixture = [manifestRequest,...required.files.map(f=>assetRoot+f)];
    assert.ok(data.firstMovement && data.nearbyReady);
    assert.ok(data.timeOrigin + data.firstMovement.at >= input.down);
    for (const f of fixture) assert.ok(resource(f)?.endMs <= data.nearbyReady.at + .2, f);
    assert.ok(resource('/world/next/').encoded > 0);
    assert.ok(data.resources.every(r=>r.encoded > 0 && r.transfer >= r.encoded));
    assert.deepEqual(bad,[]);
    assert.deepEqual(errors,[]);
    const assets = requests.filter(p=>p.startsWith(assetRoot));
    assert.equal(new Set(assets).size,assets.length);
    if (camera === 'seam') {
      const r = resource(target);
      const pending = data.trace.find(p=>p.pending === 1);
      const previous = data.trace[data.trace.indexOf(pending)-1];
      const bounds = manifest.models.find(x=>x.file==='library-sw.glb').bounds;
      assert.ok(distance(previous.eye,bounds)>52 && distance(pending.eye,bounds)<=52);
      assert.ok(r && r.startMs <= pending.at + .2 && r.endMs <= data.attach.at);
      assert.ok(data.attach.loaded === 1 && data.attach.eye[2] < 227);
      assert.deepEqual(assets.filter(p=>p.endsWith('.glb') || p.includes('/blocks/')),[target]);
      data.requestPose = pending;
    } else {
      assert.deepEqual(assets.filter(p=>p.endsWith('.glb')||p.includes('/blocks/')).sort(),fixture
        .filter(p=>p.endsWith('.glb')||p.includes('/blocks/')).sort());
    }
    const result = { browser:browser.version(), backend, camera, manifestSha256:fixtureSha,
      box, input, required:fixture, expectedStreamCount:required.stream.length, requests, frames, ...data };
    await writeFile(join(folder,'trace.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({backend,camera,first:result.start.at,moved:result.firstMovement.at,
      nearby:result.nearbyReady.at,frames:frames.length,assets:assets.length}));
  } finally {
    if (casting) await cdp.send('Page.stopScreencast').catch(()=>{});
    await Promise.allSettled(writes);
    await context.close();
  }
}
try {
  for (const camera of ['W1','seam']) await run(camera);
} finally {
  await browser.close();
}
