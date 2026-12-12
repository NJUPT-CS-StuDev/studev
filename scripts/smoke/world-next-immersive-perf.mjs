// Run against the two unchanged production dist trees. No product flags or pixel-ratio tweaks.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const roots = {base:resolve(process.env.WORLD_NEXT_BASE_DIST ?? '/tmp/world-next-base-dist'),head:resolve('dist')};
const out = resolve(process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-immersive-perf');
const manifestSha = 'f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1';
const viewport = {width:960,height:760};
const fixed = [880,464];
const groups = 4;
const schedule = [];
for (let block=0; block<groups; block++) {
  const first = block%2===0;
  for (const scenario of (first?['matched','natural']:['natural','matched'])) {
    for (const arm of (first?['base','head','head','base']:['head','base','base','head'])) {
      schedule.push({block,scenario,arm});
    }
  }
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const root of Object.values(roots)) {
  assert.equal(hash(await readFile(join(root,'world/next/assets/manifest.json'))),manifestSha);
}
await mkdir(out,{recursive:true});
// The plan is written before QA/warmup and scoring; include all runs, no discarded outliers.
const plan={base:'80b28fa5ad1f369d42a9a380653b9d3f0ed9e263',head:'92f932ae38c4125d73072d24f8083eff309fed30',
  viewport,matchedBuffer:fixed,manifestSha,backend:'webgl2',encoding:'identity',ready:'first observed render tick at actual CSS-backed dimensions',firstMovementM:.05,schedule};
const planText=JSON.stringify(plan,null,2)+'\n';
await writeFile(join(out,'plan.json'),planText);
assert.equal(await readFile(join(out,'plan.json'),'utf8'),planText);
const servers = Object.fromEntries(await Promise.all(Object.entries(roots).map(async ([arm,root])=>
  [arm,await serveWorld(root,join(root,'edgeone.json'))])));
const launchArgs=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'];
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:launchArgs});
const rows=[];
async function trial(entry) {
  const server=servers[entry.arm], cursor=server.transfers.length;
  const context=await browser.newContext({viewport,deviceScaleFactor:1,serviceWorkers:'block'});
  const errors=[];
  try {
    await context.route('**/*', r=>r.request().url().startsWith(server.origin+'/')?r.continue():r.abort());
    await context.addInitScript(buffer=>{
      const receipt=window.__walkReceipt={};
      const setup=new MutationObserver(()=>{
        if (buffer && document.head && !document.querySelector('[data-perf-lock]')) {
          const css=document.createElement('style');
          css.dataset.perfLock='';
          css.textContent='.viewport { inset:auto !important; width:'+buffer[0]+'px !important; height:'+buffer[1]+'px !important }';
          document.head.append(css);
        }
        const root=document.querySelector('[data-world-next]');
        const canvas=root?.querySelector('canvas');
        if (!canvas || !root.dataset.backend || !root.dataset.eye) return;
        const eye=root.dataset.eye.split(',').map(Number);
        receipt.firstSubmit ??= performance.now();
        // The renderer can publish its backend before the first ResizeObserver
        // callback. Do not send input against the default 300×150 buffer.
        if (!receipt.ready) {
          const sized = canvas.width===canvas.clientWidth && canvas.height===canvas.clientHeight;
          if (!sized || canvas.width<400 || canvas.height<350 ||
              (buffer && (canvas.width!==buffer[0] || canvas.height!==buffer[1]))) return;
          receipt.ready=performance.now();
          receipt.start=eye;
          receipt.backend=root.dataset.backend;
          receipt.buffer=[canvas.width,canvas.height];
          receipt.css=[canvas.clientWidth,canvas.clientHeight];
          receipt.controlWidth=innerWidth;
          // Focus cannot scroll or wait for actionability; send a real key from the runner.
          canvas.focus({preventScroll:true});
        }
        if (receipt.key && !receipt.motion && Math.hypot(eye[0]-receipt.start[0],eye[2]-receipt.start[2])>=.05) {
          receipt.motion=performance.now();
          receipt.finish=eye;
          setup.disconnect();
        }
      });
      setup.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-eye','data-backend']});
      document.addEventListener('keydown',e=>{
        if (e.code==='KeyW' && receipt.ready && !receipt.key) receipt.key=performance.now();
      },true);
    },entry.scenario==='matched'?fixed:null);
    const page=await context.newPage();
    page.on('pageerror', e=>errors.push(e.message));
    const res=await page.goto(server.origin+'/world/next/?backend=webgl2',{waitUntil:'domcontentloaded'});
    assert.equal(res.status(),200);
    await page.waitForFunction(()=>Number.isFinite(window.__walkReceipt.ready),{},{polling:10,timeout:30000});
    await page.keyboard.down('w');
    let observed;
    try {
      await page.waitForFunction(()=>Number.isFinite(window.__walkReceipt.motion),{},{polling:10,timeout:20000});
      observed=await page.evaluate(()=>({...window.__walkReceipt,timeOrigin:performance.timeOrigin,userAgent:navigator.userAgent}));
    } finally { await page.keyboard.up('w'); }
    assert.deepEqual(errors,[]);
    assert.equal(observed.backend,'webgl2');
    assert.equal(observed.controlWidth,viewport.width);
    assert.ok(observed.motion>=observed.key && observed.key>=observed.ready && observed.ready>=observed.firstSubmit);
    if (entry.scenario==='matched') assert.deepEqual(observed.buffer,fixed);
    const completed=server.transfers.slice(cursor).filter(r=>r.status===200 && r.finishedAt<=observed.timeOrigin+observed.motion);
    return {...entry,...observed,responseBytes:completed.reduce((sum,r)=>sum+r.bytes,0),requests:completed.length};
  } finally { await context.close(); }
}
try {
  // Warm up Chromium/GPU without counting the two runs; the scored contexts are all fresh.
  for (const arm of ['base','head']) await trial({arm,scenario:'matched'});
  for (const entry of schedule) {
    const row=await trial(entry);
    rows.push(row);
    await writeFile(join(out,'trials.json'),JSON.stringify(rows,null,2)+'\n');
    console.log(JSON.stringify({block:row.block,scenario:row.scenario,arm:row.arm,buffer:row.buffer,
      readyMs:Math.round(row.ready),motionMs:Math.round(row.motion),responseBytes:row.responseBytes}));
  }
  assert.equal(rows.length,schedule.length);
  const median = list => {
    const a=[...list].sort((x,y)=>x-y);
    return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
  };
  const summary={};
  for (const scenario of ['matched','natural']) {
    const a=rows.filter(r=>r.scenario===scenario && r.arm==='base');
    const b=rows.filter(r=>r.scenario===scenario && r.arm==='head');
    for (const group of [a,b]) assert.ok(group.every(r=>String(r.buffer)===String(group[0].buffer)));
    const stats=rs=>({n:rs.length,buffer:rs[0].buffer,css:rs[0].css,firstSubmit:median(rs.map(r=>r.firstSubmit)),ready:median(rs.map(r=>r.ready)),
      firstMove:median(rs.map(r=>r.motion)),keyToMove:median(rs.map(r=>r.motion-r.key)),
      bytes:median(rs.map(r=>r.responseBytes)),requests:median(rs.map(r=>r.requests))});
    const pairs=a.map((r,i)=>b[i].motion-r.motion);
    const byBlock=Array.from({length:groups},(_,i)=>median(b.filter(r=>r.block===i).map(r=>r.motion))-
      median(a.filter(r=>r.block===i).map(r=>r.motion)));
    summary[scenario]={base:stats(a),head:stats(b),pairedMedianDelta:median(pairs),pairs,byBlock};
  }
  await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
  console.log(JSON.stringify(summary));
} finally {
  await browser.close();
  await Promise.all(Object.values(servers).map(s=>s.close()));
}
