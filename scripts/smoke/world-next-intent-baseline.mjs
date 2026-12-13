import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

// Baseline only: do not equate popstate with a native activation or treat
// absent application state as a pass on its acceptance criteria.
const dist=process.env.WORLD_NEXT_DIST??'dist';
const out=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out,'set WORLD_NEXT_EVIDENCE to an output directory');
const bytes=await readFile(join(dist,'world/next/assets/manifest.json'));
const manifest=JSON.parse(bytes);
assert.ok(manifest.preview_starts?.['south-gate']);
const sha256=createHash('sha256').update(bytes).digest('hex');
const site=await serveWorld(dist,'edgeone.json');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const room={place:'仙林/教3-201',f:'1',t:'2026-12-11T09:42'};
const gate={place:'仙林/南门'};
const bike={from:gate.place,nav:room.place,mode:'bike',t:room.t};
const url=q=>site.origin+'/world/next/?'+new URLSearchParams({backend:'webgl2',...q});
const root='[data-world-next]';
const rows=[];
const digest=buffer=>createHash('sha256').update(buffer).digest('hex');
let unblock;
try {
  const page=await browser.newPage({viewport:{width:640,height:400},serviceWorkers:'block'});
  const requests=[], errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.historyEvidence={pop:0,keys:[],id:performance.timeOrigin};
    addEventListener('popstate',()=>window.historyEvidence.pop++);
    addEventListener('keydown',e=>window.historyEvidence.keys.push({key:e.key,trusted:e.isTrusted}));
  });
  let seen, release;
  const waiting=new Promise(resolve=>seen=resolve);
  const hold=new Promise(resolve=>release=resolve);
  unblock=release;
  let pending=true, heldManifest=0;
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    requests.push({path:u.pathname,kind:r.request().resourceType(),sameOrigin:u.origin===site.origin});
    if (u.origin!==site.origin) return r.abort();
    if (pending && u.pathname==='/world/next/assets/manifest.json') {
      heldManifest++;
      seen();
      await hold;
    }
    return r.continue();
  });
  const snap=()=>page.locator(root).evaluate(el=>({
    eye:el.dataset.eye?.split(',').map(Number)??null,
    mode:el.dataset.viewMode,
    ready:el.dataset.backend??null,
    navControls:el.querySelectorAll('[data-route], [data-floor], [data-place], [data-room-day]').length,
    ...window.historyEvidence,
  }));
  const next=async q=>{
    const n=(await snap()).pop;
    // Use a real history traversal without reloading. No native bridge is simulated.
    await page.evaluate(target=>{
      history.pushState(null,'',target);
      history.pushState(null,'',location.href);
      history.back();
    },url(q));
    await page.waitForFunction(n=>window.historyEvidence.pop>n,n);
    return snap();
  };
  await page.goto(url(room),{waitUntil:'domcontentloaded'});
  await waiting;
  const pre=await snap();
  assert.equal(pre.ready,null);
  await next(gate);
  pending=false;
  release();
  await page.locator('[data-backend=webgl2]').waitFor({timeout:60000});
  const warm=await snap();
  assert.equal(warm.pop,1);
  const [x,,z]=manifest.cameras.W1.position;
  assert.ok(Math.hypot(warm.eye[0]-x,warm.eye[2]-z)<.001);
  assert.equal(warm.navControls,0);
  assert.equal(heldManifest,1);
  rows.push({id:'before-ready-history',observed:'One real popstate before manifest returns; initial W1 stays selected; no room or destination UI',pre,warm});
  const count=()=>requests.filter(r=>r.kind==='document').length;
  const firstCount=count();
  const requestsAtReady=requests.length;
  const dataPath=/room.?day|(?:^|\/)network\.json|\/campus-release|\/campus-pointer/i;

  for (const [id,q] of [
    ['warm-place-cancels-preview',bike],['warm-place-then-gate',gate],
    ['warm-notification-url-only',{nav:gate.place,mode:'walk'}],
    ['explicit-bad-origin-after-preview',{from:'missing-fixture-id',nav:room.place}],
    ['repeat-link-first',room],['repeat-link-second',room],
  ]) {
    const s=await next(q);
    assert.equal(s.id,warm.id);
    assert.equal(s.navControls,0);
    assert.equal(count(),firstCount);
    rows.push({id,observed:'Same document; preview does not consume this business intent',state:s});
  }
  await page.locator('[data-mode=overview]').click();
  assert.equal((await snap()).mode,'overview');
  await page.locator('[data-mode=walk]').click();
  const returned=await snap();
  assert.equal(returned.mode,'walk');
  const returnDelta=Math.hypot(...returned.eye.map((v,i)=>v-warm.eye[i]));
  assert.ok(returnDelta<.001);
  const canvas=page.locator(root+' canvas');
  await canvas.focus();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(({selector,eye})=>{
      const p=document.querySelector(selector).dataset.eye.split(',').map(Number);
      return Math.hypot(p[0]-eye[0],p[2]-eye[2])>.35;
    },{selector:root,eye:returned.eye},{timeout:20000});
  } finally { await page.keyboard.up('w'); }
  const moved=await snap();
  assert.ok(moved.keys.some(e=>e.key==='w'&&e.trusted));
  assert.equal(count(),firstCount);
  assert.equal(moved.id,warm.id);
  const walkedM=Math.hypot(moved.eye[0]-returned.eye[0],moved.eye[2]-returned.eye[2]);
  const screenshot=await canvas.screenshot({path:join(out,'history-then-walk.png')});
  rows.push({id:'camera-return-then-walk',returnDelta,walkedM,screenshotSha256:digest(screenshot),state:moved});
  const hotData=requests.slice(requestsAtReady).filter(r=>dataPath.test(r.path));
  assert.deepEqual(hotData,[]);
  // Fully cold query, separate document, no query rewriting.
  await page.goto(url(room),{waitUntil:'domcontentloaded'});
  await page.locator('[data-backend=webgl2]').waitFor({timeout:60000});
  const cold=await snap();
  assert.notEqual(cold.id,warm.id);
  assert.ok(Math.hypot(cold.eye[0]-x,cold.eye[2]-z)<.001);
  assert.equal(cold.navControls,0);
  rows.unshift({id:'cold-room',observed:'Walk at W1; room/floor/time not presented',state:cold});
  const data=requests.filter(r=>dataPath.test(r.path) && r.path!=='/campus-pointer-v5.json');
  const blockedSitePointers=requests.filter(r=>r.path==='/campus-pointer-v5.json' && !r.sameOrigin);

  const legacy=requests.filter(r=>/^\/world\/(?:runtime\/|assets\/|$)/.test(r.path));
  assert.deepEqual(data,[]);
  assert.deepEqual(legacy,[]);
  assert.deepEqual(errors,[]);
  const receipt={previewManifestSha256:sha256, heldManifest, warmDocuments:firstCount, rows,
    requestCounts:{data:data.length,hotData:hotData.length,legacy:legacy.length,blockedSitePointers:blockedSitePointers.length}, errors,
    notExercised:['native activation','held route and RoomDay payloads (none requested)','active guidance (absent)']};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({sha256,rows:rows.length,pop:moved.pop,returnDelta,walkedM,data:data.length,legacy:legacy.length,blockedSitePointers:blockedSitePointers.length}));
} finally {
  unblock?.();
  await browser.close();
  await site.close();
}
