// Paired cloud diagnostic, not a hardware FPS or presentation receipt.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const roots = { base: resolve(process.env.WORLD_NEXT_BASE_DIST ?? '/tmp/world-next-base-dist'), head: resolve('dist') };
const out = resolve(process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-solar-perf');
const manifestSha = 'f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1';
const instant = '2026-09-15T15:15:00+08:00'; // The unmodified base's hard-coded solar instant.
const viewport = { width:960, height:760 };
const backends = ['webgl2', 'webgpu'];
const schedule = backends.flatMap(backend => Array.from({ length:4 }, (_, b) => {
  const arms = b%2 ? ['head','base','base','head'] : ['base','head','head','base'];
  return arms.map((arm, i) => ({ backend, arm, pair:2*b + Math.floor(i/2) }));
}).flat());
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const assetPrefix = '/world/next/assets/';
const servers = {};
const rows = [];
const median = list => {
  const s = [...list].sort((a,b)=>a-b);
  return (s[(s.length-1)>>1]+s[s.length>>1])/2;
};
const percentile = (list, p) => [...list].sort((a,b)=>a-b)[Math.ceil(list.length*p)-1];
let browser;
await mkdir(out, { recursive:true });
try {
  for (const [arm, root] of Object.entries(roots)) {
    assert.equal(hash(await readFile(join(root, assetPrefix, 'manifest.json'))),manifestSha);
    servers[arm] = await serveWorld(root, join(root,'edgeone.json'));
  }
  const assets = async arm => Object.fromEntries(await Promise.all(servers[arm].files
    .filter(({path}) => path.startsWith(assetPrefix))
    .map(async ({ path }) => [path, hash(await readFile(join(roots[arm], path)))])));
  const assetHashes = await assets('base');
  assert.deepEqual(await assets('head'),assetHashes);
  const plan = { base:'92f932ae38c4125d73072d24f8083eff309fed30',head:'8ab52b4b9a56b58b593c442c4ae5962a2d085ad4',
    instant, viewport, dpr:1, software:'SwiftShader', encoding:'identity', warmups:'one per arm/backend; only scored rows reported',
    firstSubmit:'first mutation after renderer.render; not a presented frame',
    firstMove:'W key; 0.05 m planar displacement', walkSampleMinMs:1200, walkSampleMinIntervals:8,
    frameGap:'intervals between completed render calls observed via eye mutations; not GPU durations',
    bytes:'completed HTTP bodies at first 0.05 m planar motion, not CDN bytes',
    manifestSha, assetHashes, schedule };
  const serialized = JSON.stringify(plan,null,2)+'\n';
  await writeFile(join(out,'plan.json'),serialized,{flag:'wx'});
  assert.equal(await readFile(join(out,'plan.json'),'utf8'),serialized);
  const trial = async (entry, capture) => {
    const host = servers[entry.arm], cursor = host.transfers.length;
    const context = await browser.newContext({viewport,deviceScaleFactor:1,timezoneId:'UTC',serviceWorkers:'block'});
    try {
      await context.route('**/*', r=>r.request().url().startsWith(host.origin+'/')?r.continue():r.abort());
      await context.addInitScript(time => {
        const NativeDate = Date;
        window.Date = class extends NativeDate {
          constructor(...args) { super(...(args.length ? args : [time])); }
        };
        const receipt = window.__walkReceipt = { gaps:[] };
        const setup = new MutationObserver(()=>{
          const root = document.querySelector('[data-world-next]');
          const canvas = root?.querySelector('canvas');
          if (!canvas || !root.dataset.backend || !root.dataset.eye) return;
          const now = performance.now(), eye = root.dataset.eye.split(',').map(Number);
          receipt.firstSubmit ??= now;
          if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight || canvas.width<400) return;
          if (!receipt.ready) {
            receipt.ready = now; receipt.start = eye; receipt.backend = root.dataset.backend;
            receipt.buffer = [canvas.width,canvas.height]; canvas.focus({preventScroll:true});
          }
          if (!receipt.key) return;
          if (!receipt.motion && Math.hypot(eye[0]-receipt.start[0],eye[2]-receipt.start[2])>=.05) receipt.motion = now;
          if (!receipt.motion) return;
          if (receipt.last != null) receipt.gaps.push(now-receipt.last);
          receipt.last = now;
          if (now-receipt.motion >= 1200 && receipt.gaps.length>=8) {
            receipt.finish = eye; receipt.done = now; setup.disconnect();
          }
        });
        setup.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-eye','data-backend']});
        document.addEventListener('keydown', e=>{
          if(e.code==='KeyW' && receipt.ready && !receipt.key) receipt.key=performance.now();
        }, true);
      }, Date.parse(instant));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error=>errors.push(error.message));
      page.on('console', message=>{
        if(message.type()!=='error') return;
        const url=message.location().url;
        if(message.text()==='Failed to load resource: net::ERR_FAILED' && url && !url.startsWith(host.origin+'/')) return;
        errors.push(message.text());
      });
      page.on('requestfailed', r=>{
        if(r.url().startsWith(host.origin+'/')) errors.push(r.url()+': '+r.failure()?.errorText);
      });
      page.on('response', r=>{
        if(r.url().startsWith(host.origin+'/') && r.status()>=400) errors.push(r.url()+': '+r.status());
      });
      assert.equal((await page.goto(host.origin+'/world/next/?camera=W1&backend='+entry.backend,{waitUntil:'domcontentloaded'})).status(),200);
      await page.waitForFunction(()=>window.__walkReceipt.ready,null,{polling:10,timeout:30000});
      await page.keyboard.down('w');
      let r;
      try {
        await page.waitForFunction(()=>window.__walkReceipt.done,null,{polling:10,timeout:45000});
        r = await page.evaluate(()=>({...window.__walkReceipt,timeOrigin:performance.timeOrigin,userAgent:navigator.userAgent}));
      } finally { await page.keyboard.up('w'); }
      assert.deepEqual(errors,[]);
      assert.equal(r.backend,entry.backend);
      assert.deepEqual(r.buffer,[viewport.width,viewport.height]);
      assert.ok(r.key>=r.ready && r.motion>=r.key && r.ready>=r.firstSubmit && r.gaps.length>=8);
      const walkM = Math.hypot(r.finish[0]-r.start[0],r.finish[2]-r.start[2]);
      assert.ok(walkM>=.05);
      const received = host.transfers.slice(cursor).filter(row=>[200,206].includes(row.status) && row.finishedAt<=r.timeOrigin+r.motion);
      if(capture) await page.screenshot({path:join(out,entry.backend+'-'+entry.arm+'-walk.png')});
      return { ...entry,...r,walkM,keyToMove:r.motion-r.key,frameGapMedian:median(r.gaps),frameGapP95:percentile(r.gaps,.95),
        responseBytes:received.reduce((sum,row)=>sum+row.bytes,0),requests:received.length };
    } finally { await context.close(); }
  };
  for (const backend of backends) {
    const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'];
    if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
    browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
    for (const arm of ['base','head']) await trial({backend,arm});
    for (const entry of schedule.filter(e=>e.backend===backend)) {
      const row = await trial(entry,entry.pair===7);
      rows.push(row);
      await writeFile(join(out,'trials.json'),JSON.stringify(rows,null,2)+'\n');
      console.log(JSON.stringify({backend,arm:entry.arm,pair:entry.pair,first:row.firstSubmit,move:row.motion,gap:row.frameGapMedian,walkM:row.walkM,bytes:row.responseBytes}));
    }
    await browser.close(); browser=undefined;
  }
  assert.equal(rows.length,schedule.length);
  const keys=['firstSubmit','motion','keyToMove','frameGapMedian','frameGapP95','responseBytes','walkM'];
  const report = Object.fromEntries(backends.map(backend=>{
    const arms = Object.fromEntries(['base','head'].map(arm=>[arm,rows.filter(r=>r.arm===arm&&r.backend===backend)]));
    const metric = key => {
      const deltas = arms.head.map((r,i)=>{assert.equal(r.pair,arms.base[i].pair);return r[key]-arms.base[i][key]});
      return {base:median(arms.base.map(r=>r[key])),head:median(arms.head.map(r=>r[key])),pairedMedianDelta:median(deltas),deltas};
    };
    return [backend,Object.fromEntries(keys.map(key=>[key,metric(key)]))];
  }));
  await writeFile(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
} finally {
  await browser?.close();
  await Promise.all(Object.values(servers).map(s=>s.close()));
}
