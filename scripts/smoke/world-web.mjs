// Drive the deployed client and real native player. No intercepted resources, mocked WASM,
// injected positions, mocked saves or browser-side teleport calls.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, devices } from 'playwright-core';
import sharp from 'sharp';
import { serveWorld } from './world-origin.mjs';

const env=process.env;
const evidence=resolve(env.WORLD_EVIDENCE_DIR||'artifacts/world-web'), timeout=Number(env.WORLD_TIMEOUT_MS||180000);
const label=env.WORLD_EVIDENCE_KIND, place=env.WORLD_PROBE_TARGET;
assert.ok(['prototype','source-build','release'].includes(label),'set WORLD_EVIDENCE_KIND=prototype, source-build or release');
assert.ok(place && env.WORLD_PLACES,'provide WORLD_PROBE_TARGET and an independently verified WORLD_PLACES');
const target=JSON.parse(await readFile(env.WORLD_PLACES,'utf8')).places[place];
assert.ok(Array.isArray(target)&&target.length===3&&target.every(Number.isFinite),'missing expected anchor');
await mkdir(evidence,{recursive:true});
const report={kind:label, target:{place,position:target}, startedAt:new Date().toISOString(), mode:'loopback static dist; identity HTTP bodies (no CDN encoding)', scenarios:{}};
const write=()=>writeFile(join(evidence,'report.json'),JSON.stringify(report,null,2)+'\n');
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const server=await serveWorld(resolve(env.WORLD_DIST||'dist'),resolve(env.WORLD_EDGE_CONFIG||'edgeone.json'));
let browser;
try {
  report.assets={count:server.files.length,max:[...server.files].sort((a,b)=>b.bytes-a.bytes)[0],
    tooLarge:server.files.filter(f=>f.bytes>=25_000_000)};
  for (const [path,isolated] of [['/world/',true],['/map/',false]]) {
    const r=await fetch(server.origin+path,{method:'HEAD'});
    assert.equal(r.status,200,'missing production page: '+path);
    assert.equal(r.headers.get('Cross-Origin-Opener-Policy'),isolated?'same-origin':null,'COOP '+path);
    assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'),isolated?'require-corp':null,'COEP '+path);
  }
  const releaseResp=await fetch(server.origin+'/world/release.json');
  assert.equal(releaseResp.status,200,'missing staged /world/release.json');
  report.release=await releaseResp.json();
  assert.equal(report.assets.tooLarge.length,0,'world asset exceeds host cap');
  browser=await chromium.launch({headless:true,executablePath:env.WORLD_CHROMIUM||undefined,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const cdp=await browser.newBrowserCDPSession();
  const hw=await cdp.send('SystemInfo.getInfo');
  report.browser={version:browser.version(),renderer:hw.gpu.auxAttributes.glRenderer};
  assert.match(report.browser.renderer,/SwiftShader/i);
  await cdp.detach();
  async function run(device) {
    const mobile=device==='mobile';
    const scenario=report.scenarios[device]={status:'running',screenshots:[],errors:[],consoleTail:[],externalRequests:[]};
    const ctx=await browser.newContext(mobile?{...devices['Pixel 7 landscape'],serviceWorkers:'block',locale:'zh-CN'}:
      {viewport:{width:1100,height:700},serviceWorkers:'block',locale:'zh-CN'});
    const page=await ctx.newPage(); let startRequest;
    const externalSizes=[],externalPending=new Set();
    ctx.on('requestfinished',q=>{
      const u=new URL(q.url()); if(!['http:','https:'].includes(u.protocol)||u.origin===server.origin) return;
      const record={url:u.origin+u.pathname}; externalSizes.push(record);
      const pending=q.sizes().then(sz=>{
        const t=q.timing();Object.assign(record,{finishedAt:t.startTime+t.responseEnd,bytes:sz.responseBodySize});
      }).catch(e=>{record.error=String(e);}).finally(()=>externalPending.delete(pending));externalPending.add(pending);
    });
    ctx.on('request',r=>{const u=new URL(r.url());if(['http:','https:'].includes(u.protocol)&&u.origin!==server.origin) scenario.externalRequests.push(u.origin+u.pathname);});
    page.on('pageerror',e=>scenario.errors.push(String(e)));
    page.on('console',m=>{
      const line=m.text().slice(0,400); if(m.type()==='error') scenario.errors.push(line);
      scenario.consoleTail.push({level:m.type(),text:line});if(scenario.consoleTail.length>100)scenario.consoleTail.shift();
    });
    await ctx.addInitScript(()=>{if(window===window.top){
      window.__worldTestLog=[];
      window.addEventListener('studev:world-state',e=>{const d=e.detail;
        if(d.type!=='progress') window.__worldTestLog.push({...d,t:performance.now()});});
    }});
    const pos=(e)=>e.type==='position';
    const logs=()=>page.evaluate(()=>({t0:performance.timeOrigin,events:window.__worldTestLog||[]}));
    async function waitFor(phase) {
      await page.waitForFunction(phase=>window.__worldTestLog?.some(e=>e.type==='error'||e.type==='invalid-place'||
        (e.type===phase || (e.type==='position'&&e.phase===phase))),phase,{timeout});
      const {events}=await logs();
      assert.ok(!events.some(e=>e.type==='error'||e.type==='invalid-place'),'world runtime rejected launch: '+JSON.stringify(events));
      return events.find(e=>e.type===phase || (pos(e)&&e.phase===phase));
    }
    const canvas=page.frameLocator('iframe[data-world-engine]').locator('#canvas');
    async function snapshot(name,measure=true) {
      const file=join(evidence,device+'-'+name+'.png');await page.screenshot({path:file,timeout:30000});scenario.screenshots.push(file);
      if(measure) {
        const pixels=await canvas.screenshot({timeout:30000});const stats=await sharp(pixels).stats();
        assert.ok(stats.channels.slice(0,3).some(c=>c.stdev>5),'game canvas is nearly flat');
      }
    }
    const url=new URL('/world/', server.origin);
    for(const [k,v] of new URLSearchParams(env.WORLD_DIAGNOSTIC_QUERY||'')) url.searchParams.set(k,v);
    try {
      // Do not include preflight HEAD requests. Each device gets a new origin storage/cold HTTP cache via its context.
      startRequest=server.transfers.length;await write();
      await page.goto(url.href,{waitUntil:'domcontentloaded',timeout});
      assert.equal(await page.evaluate(()=>window.crossOriginIsolated),true);
      const ff=await waitFor('first-frame'), joined=await waitFor('join'), terrain=await waitFor('world-frame'), interactive=await waitFor('player-ready');
      assert.ok(interactive.t>=terrain.t && interactive.t>=joined.t, 'frame exposed before geometry and player');
      const {t0}=await logs(); const seen=server.transfers.slice(startRequest);
      await Promise.allSettled([...externalPending]);
      const extBy=(stamp)=>externalSizes.filter(r=>Number.isFinite(r.finishedAt)&&r.finishedAt<=t0+stamp).reduce((a,r)=>a+r.bytes,0);
      const by=(stamp)=>seen.filter(r=>r.finishedAt && r.finishedAt<=t0+stamp && r.status>=200 && r.status<300).reduce((a,r)=>a+r.bytes,0);
      scenario.cold={firstNativeFrameMs:ff.t,firstWorldFrameMs:terrain.t,completedLocalBodyBytesAtWorldFrame:by(terrain.t),joinMs:joined.t,playerReadyMs:interactive.t,completedObservedExternalBodyBytes:{atNativeFrame:extBy(ff.t),atWorldFrame:extBy(terrain.t),atJoin:extBy(joined.t),atPlayerReady:extBy(interactive.t)},completedLocalBodyBytesAtPlayerReady:by(interactive.t),completedLocalBodyBytesAtFirstFrame:by(ff.t),
        completedLocalBodyBytesAtJoin:by(joined.t),requests:seen.map(({path,status,bytes})=>({path,status,bytes}))};
      // The cold context must consume each startup hint once. Count the upstream
      // GETs and their full identity bodies; DOM link counts miss mismatched fetches.
      for (const file of ['luanti.js','luanti.wasm']) {
        const path = `/world/assets/${report.release.engine}/${file}`;
        const requests = seen.filter(row => row.path === path);
        assert.equal(requests.length, 1, 'duplicate or missing cold transfer: ' + path);
        assert.equal(requests[0].status, 200);
        assert.equal(requests[0].bytes, server.files.find(row => row.path === path)?.bytes);
      }
      assert.ok(seen.some(r=>/world\.pack(?:[./-]|$)/.test(r.path)&&r.status>=200&&r.status<300),'no world.pack transfer');
      const versioned=seen.find(r=>r.path.startsWith('/world/assets/'));
      assert.ok(versioned,'no versioned game asset was loaded');
      assert.match((await fetch(server.origin+versioned.path,{method:'HEAD'})).headers.get('cache-control')||'',/immutable/);
      await write();await canvas.waitFor({state:'visible',timeout});await snapshot('join');
      const before=(await logs()).events.filter(pos).at(-1).position;
      const box=await canvas.boundingBox();assert.ok(box);
      const startT=await page.evaluate(()=>performance.now());
      if(mobile) {
        const session=await ctx.newCDPSession(page);
        const finger=(x,y)=>[{x,y,id:1,radiusX:5,radiusY:5,force:1}];
        const x=box.x+box.width*.19,y=box.y+box.height*.77,dy=Math.min(90,box.height*.22);
        try {
          await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:finger(x,y)});
          for(let i=1;i<=8;i++) { await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:finger(x,y-dy*i/8)}); await page.waitForTimeout(30);}
          await page.waitForTimeout(5000);
        } finally {await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();}
      } else {
        await canvas.focus(); // Don't rotate the camera by warping a pointer from the browser chrome.
        await page.keyboard.down('KeyW');try {await page.waitForTimeout(5000);}finally{await page.keyboard.up('KeyW');}
      }
      await page.waitForFunction(({t,p})=>window.__worldTestLog.some(e=>e.t>=t&&e.phase==='move'&&
        Math.hypot(e.position[0]-p[0],e.position[2]-p[2])>=1),{t:startT,p:before},{timeout:15000});
      const moves=(await logs()).events.filter(e=>e.phase==='move'&&e.t>=startT);
      const after=moves.at(-1).position;
      scenario.walk={inputStartMs:startT,firstActualMotionMs:moves.find(e=>distance(e.position,before)>=0.05)?.t,from:before,to:after,horizontalNodes:distance(before,after),control:mobile?'trusted touch drag (5 s)':'W (5 s)'};
      assert.ok(scenario.walk.horizontalNodes>=1,'only vertical motion or collision');
      await snapshot('walk');await write();
      // Wait for a later join on the *same* context/origin to prove that real volume writes survive navigation.
      if(!mobile){
        const volume=await page.evaluate(async()=>{const dir=await navigator.storage.getDirectory();
          return (await (await dir.getFileHandle('luanti.vol')).getFile()).size;});
        assert.ok(volume>0,'empty persistent volume');scenario.volumeBytes=volume;
        await page.waitForTimeout(Number(env.WORLD_SAVE_WAIT_MS||10000));
        // Key-up isn't the position saved: physics can coast or the final server update
        // can arrive afterwards. Compare the last actual position before navigation.
        const settled=(await logs()).events.filter(pos).at(-1).position;
        const certainty=(await logs()).events.filter(pos).at(-1).t;
        assert.ok((await page.evaluate(()=>performance.now()))-certainty>=1000,'player still moving at save check');
        await page.goto('about:blank');await page.goto(url.href,{waitUntil:'domcontentloaded',timeout});
        const restored=await waitFor('join');
        scenario.restored={beforeUnload:settled,position:restored.position,
          deltaNodes:Math.hypot(...settled.map((v,i)=>v-restored.position[i]))};
        assert.ok(scenario.restored.deltaNodes<=1 && distance(before,restored.position)>=1,'walked position was not restored');
        await page.goto('about:blank');url.searchParams.set('at',place);
        await page.goto(url.href,{waitUntil:'domcontentloaded',timeout});await waitFor('first-frame');
        const got=await waitFor('teleport');await waitFor('world-frame');await waitFor('player-ready');
        assert.ok(distance(target,before)>2,'deep-link target must not coincide with spawn');
        const error=Math.hypot(...target.map((v,i)=>v-got.position[i]));
        scenario.teleport={actual:got.position,errorNodes:error};
        assert.ok(error<=.25,'native teleport position differs from independently authored anchor'); await snapshot('teleport');
        // Secondary observation after physics has had time to run; never replace the
        // engine's immediate three-axis anchor assertion with a relaxed settled one.
        await page.waitForTimeout(2500);
        const settledTeleport=(await logs()).events.filter(pos).at(-1);
        scenario.teleport.afterWorldLoad={position:settledTeleport.position,observedMs:settledTeleport.t,
          horizontalDelta:distance(target,settledTeleport.position),heightDelta:settledTeleport.position[1]-target[1]};
      }
      scenario.status='pass';
    } catch(e) { scenario.status='failed';scenario.reason=String(e);scenario.lastEvents=await logs().catch(()=>null);
      await snapshot('failure',false).catch(()=>{});throw e;
    } finally { scenario.transfers=server.transfers.slice(startRequest);await Promise.allSettled([...externalPending]);scenario.observedExternalTransfers=externalSizes;await ctx.close();await write();}
  }
  const errors=[];
  for(const device of ['desktop','mobile']) {try {await run(device);}catch(e){errors.push(device+': '+String(e));}}
  assert.deepEqual(errors,[]);report.status='pass';
} catch(e) {report.status='failed';report.reason=String(e);process.exitCode=1;}
finally {await browser?.close();await server.close();await write();console.log(report.status,join(evidence,'report.json'),report.reason||'');}
