import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const {WORLD_AB_BASE:base, WORLD_AB_CANDIDATE:candidate, WORLD_AB_OUT:out, WORLD_AB_DEVICE:device,
  WORLD_AB_MANIFEST:hash, WORLD_AB_GPU:gpu, WORLD_AB_SITE:site, WORLD_AB_CDP:cdp, CHROME_BIN} = process.env;
const backend=process.env.WORLD_AB_BACKEND??'webgl2';
const samples=Number(process.env.WORLD_AB_SAMPLES??'4');
assert.ok(base && candidate && base!==candidate && out && device && gpu && site &&
  /^[a-f0-9]{64}$/.test(hash) && ['webgl2','webgpu'].includes(backend) && Number.isInteger(samples) && samples>=2);
const selected=['baseline','candidate'];
const hosts={baseline:new URL(base),candidate:new URL(candidate)};
for(const url of Object.values(hosts)) {
  assert.equal(url.pathname,'/world/next/');
  assert.equal(url.search,'');
  assert.equal(url.hash,'');
}
const browser=cdp ? await chromium.connectOverCDP(cdp) : await chromium.launch({executablePath:CHROME_BIN,headless:false});
const records=[];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const report=()=>writeFile(join(out,'receipt.json'),JSON.stringify({device,gpu,site,browser:browser.version(),
  backend,manifestSha256:hash,pairsPlanned:samples,records},null,2)+'\n');
await mkdir(out,{recursive:true});
try {
  for(let pair=0;pair<samples;pair++) for(const label of pair%2 ? [...selected].reverse() : selected) {
    const context=await browser.newContext({viewport:null});
    const row={pair:pair+1,label,origin:hosts[label].origin};
    records.push(row);
    try {
      const page=await context.newPage(), errors=[], seen=new Map();
      page.on('pageerror',error=>errors.push(error.message));
      page.on('console',msg=>{if(msg.type()==='error' && msg.text().startsWith('World preview')) errors.push(msg.text());});
      page.on('response',resp=>{if(new URL(resp.url()).origin===hosts[label].origin) seen.set(new URL(resp.url()).pathname,resp);});
      await page.addInitScript(()=>{
        const s=window.overviewAB={first:null,dispatch:null,moved:null,overview:null,frames:[]};
        const pos=()=>document.querySelector('[data-world-next]')?.dataset.eye?.split(',').map(Number);
        let start;
        window.addEventListener('keydown',event=>{
          if(event.isTrusted && event.key==='w' && s.dispatch===null) {
            start=pos();
            s.dispatch=performance.now();
          }
        },true);
        window.addEventListener('click',event=>{
          if(event.isTrusted && event.target.closest?.('[data-mode=overview]') && s.overview===null) s.overview=performance.now();
        },true);
        const tick=t=>{
          const el=document.querySelector('[data-world-next]');
          if(s.first===null && el?.dataset.backend) s.first=performance.now();
          if(start && s.moved===null) {
            const now=pos();
            if(now && Math.hypot(now[0]-start[0], now[2]-start[2])>.10) s.moved=performance.now();
          }
          if(s.first!==null && s.frames.length<4096) s.frames.push(t);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const url=new URL(hosts[label]);
      url.searchParams.set('start','south-gate');
      url.searchParams.set('backend',backend);
      assert.equal((await page.goto(url.href,{waitUntil:'domcontentloaded'})).status(),200);
      const root=page.locator('[data-world-next][data-backend='+backend+']');
      const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
      await root.waitFor({timeout:60000});
      const loaded=await seen.get('/world/next/assets/manifest.json').body();
      assert.equal(sha(loaded),hash);
      const pack=JSON.parse(loaded);
      await root.locator('canvas').focus();
      await page.keyboard.down('w');
      try {
        await page.waitForFunction(()=>window.overviewAB.moved!==null,null,{timeout:30000});
      } finally {await page.keyboard.up('w');}
      // Stop planar movement before testing camera return. No navigation/teleport.
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const before=await eye();
      await page.locator('[data-mode=overview]').click();
      const atlas=pack.chunks.find(x=>x.kind==='overview');
      if(label==='baseline') {
        await page.waitForFunction(()=>document.querySelector('[data-world-next]').dataset.overviewLayers==='atlas',null,{timeout:240000});
        assert.equal(seen.get('/world/next/assets/'+atlas.file)?.status(),200);
      } else {
        const total=pack.chunks.filter(x=>['terrain','skeleton','trees'].includes(x.kind)).length+pack.models.length;
        const trees=pack.chunks.filter(x=>x.kind==='trees').length;
        await page.waitForFunction(({total,trees})=>{
          const d=document.querySelector('[data-world-next]').dataset;
          const b=JSON.parse(d.blocks??'{}');
          return d.overviewLayers==='geometry' && b.loaded===total && b.pending===0 &&
            JSON.parse(d.treeTiles??'[]').length===trees;
        },{total,trees},{timeout:240000});
        assert.ok(!seen.has('/world/next/assets/'+atlas.file));
      }
      const draw=await page.evaluate(async()=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return performance.now();
      });
      const snap=await page.evaluate(()=>({s:window.overviewAB,dpr:devicePixelRatio,
        viewport:[innerWidth,innerHeight],isolated:crossOriginIsolated,
        browser:navigator.userAgent,blocks:document.querySelector('[data-world-next]').dataset.blocks}));
      const {first,dispatch,moved,overview,frames}=snap.s;
      assert.ok([first,dispatch,moved,overview].every(Number.isFinite));
      assert.ok(moved>=dispatch && draw>=overview);
      await root.locator('canvas').screenshot({path:join(out,label+'-'+(pair+1)+'.png')});
      await page.locator('[data-mode=walk]').click();
      const after=await eye();
      const returnXZ=Math.hypot(before[0]-after[0],before[2]-after[2]);
      assert.ok(returnXZ<.025);
      const intervals=frames.slice(1).map((t,i)=>[t,t-frames[i]]);
      const p95=values=>values.length ? [...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1] : null;
      Object.assign(row,{firstFrameMarkerMs:first,keyToMoveMs:moved-dispatch,overviewFillMs:draw-overview,
        walkEarlyP95Ms:p95(intervals.filter(([t])=>t>=dispatch && t<=overview).map(x=>x[1])),
        overviewRAFIntervalP95Ms:p95(intervals.filter(([t])=>t>overview).map(x=>x[1])),
        returnXZ,viewport:snap.viewport,dpr:snap.dpr,isolated:snap.isolated,userAgent:snap.browser,blocks:JSON.parse(snap.blocks),errors});
      assert.deepEqual(errors,[]);
      const peer=records.find(r=>r.pair===row.pair && r!==row);
      if(peer && !peer.failure) {
        assert.deepEqual(row.viewport,peer.viewport,'same pair must use the same viewport');
        assert.equal(row.dpr,peer.dpr,'same pair must use the same device pixel ratio');
        assert.equal(row.isolated,peer.isolated,'same pair must have the same isolation policy');
      }
    } catch(error) {
      row.failure=String(error);
      process.exitCode=1;
    } finally {
      await context.close();
      await report();
    }
  }
} finally {
  await browser.close();
}
