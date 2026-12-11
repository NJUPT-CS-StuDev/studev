// Disposable Playwright hooks; the server and engine serve exact, unmodified release bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';
import { installPhaseObserver } from './startup/phase-observer.mjs';

const { WORLD_CHROMIUM, WORLD_OUT, WORLD_DIST='dist', WORLD_PROFILE='desktop' }=process.env;
assert.ok(WORLD_CHROMIUM && WORLD_OUT); assert.ok(['desktop','mobile'].includes(WORLD_PROFILE));
const dir=resolve(WORLD_DIST), release=JSON.parse(await readFile(join(dir,'world/release.json')));
const engine='13ce90c9d49ac0f22db1678813a46c054a7bd7fd';
assert.deepEqual(release,{schema:1,engine,world:'c1ba948fcc63c9b8de24def2f58ee3a6abec311b1ca38109973776ca0b2ef43f',
  places:'f1753204ef2ba750fd89e1cb6890871ff35b6bc198836bd70807d1f145c69854',bridge:'804566ace5198141e4d7481e93855d51f823ea3398554d1ef3e2f84af7a55a32'});
const hashes={'luanti.js':'829b5df0c8dc2e5c511b3f96252491acb17ea85687f634e0dfb06fcc8a663f63',
  'launcher.js':'ac225639cc9cf5830bbba67fbf8a7912bf79d4b3560b4979f93c77ba5e9448af',
  'volworker.js':'af6e5cb3fc536f9f03674bff649858d569af3eb0054357d963a02fa736e602be',
  'worker.js':'9cf6755f99a716a03bbe7a79564737b0ec96c545d4cfa5d308e35dfe8988b731',
  'luanti.wasm':'d28062332511406bf924ee93c1a3b5ebd927684a16fa1824401849b4644750cb'};
for (const [file,hash] of Object.entries(hashes)) assert.equal(createHash('sha256').update(await readFile(join(dir,'world/assets',engine,file))).digest('hex'),hash,file);
const frameHtml=await readFile(join(dir,'world/runtime/index.html'),'utf8');
const frameScript=frameHtml.match(/src="(\/_astro\/runtime\.astro_[a-zA-Z0-9._-]+\.js)"/)?.[1];assert.ok(frameScript);
const frameSha=createHash('sha256').update(await readFile(join(dir,frameScript))).digest('hex');
assert.equal(frameSha,'0fd049485074c153560c07fa6e839c26f6d575dfcea1eaf4b526ca225259c01a','use original af8e06d runtime, not the preload candidate');
const server=await serveWorld(dir,resolve('edgeone.json'));
const browser=await chromium.launch({executablePath:WORLD_CHROMIUM,headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const out={release,hashes,frameScript,frameSha,version:browser.version(),profile:WORLD_PROFILE,method:'diagnostic only: loopback identity; no added latency; SW blocked; unchanged game readiness',samples:[]};
try {
  const session=await browser.newBrowserCDPSession(); out.renderer=(await session.send('SystemInfo.getInfo')).gpu.auxAttributes.glRenderer;await session.detach();
  const ctx=await browser.newContext({...(WORLD_PROFILE==='desktop'?{viewport:{width:1100,height:700}}:devices['Pixel 7 landscape']),locale:'zh-CN',serviceWorkers:'block'});
  await ctx.addInitScript(installPhaseObserver);
  const p=await ctx.newPage(), errors=[]; p.on('pageerror',e=>errors.push(String(e)));
  for (const tag of ['cold','return']) {
    await p.goto(server.origin+'/world/',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.__worldDiagnosticPhases.some(e=>['host.player-ready','host.error'].includes(e.name)),null,{timeout:90000});
    const top=await p.evaluate(()=>({origin:performance.timeOrigin,rows:window.__worldDiagnosticPhases}));
    const fr=p.frames().find(f=>f.url().includes('/world/runtime/')); assert.ok(fr);
    const sub=await fr.evaluate(()=>({rows:window.__worldDiagnosticPhases,resources:performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/luanti.wasm')).map(r=>({start:performance.timeOrigin+r.startTime,end:performance.timeOrigin+r.responseEnd}))}));
    const rows=[...top.rows,...sub.rows].map(row=>({...row,t:row.t-top.origin})).sort((a,b)=>a.t-b.t);
    const sample={tag,rows,resources:sub.resources.map(r=>({start:r.start-top.origin,end:r.end-top.origin})),errors:[...errors]};
    out.samples.push(sample); // Retain partial signals on any precondition failure.
    assert.deepEqual(errors,[]);
    const only=n=>{const a=rows.filter(r=>r.name===n);assert.equal(a.length,1,n);return a[0].t;};
    assert.equal(sample.resources.length,1,'one WASM resource');assert.equal(rows.some(r=>r.name==='host.error'),false);
    const slots=rows.filter(r=>r.name==='pool.workerReady').map(r=>r.detail).sort((a,b)=>a-b);
    assert.deepEqual(slots,Array.from({length:22},(_,i)=>i+1),'each initial pthread ACK');
    const volume=rows.filter(r=>r.name==='volume.handlesObserved');assert.equal(volume.length,1);assert.equal(volume[0].detail,1,'OPFS handles opened');
    // Async delivery times are observed on the browser thread, not worker-side CPU timestamps.
    const main=only('done.main_called'), native=only('host.first-frame'), join=only('host.join'), terrain=only('host.world-frame'), ready=only('host.player-ready');
    const imports=only('wasm.instantiateStreaming.importsSupplied'), linked=only('wasm.instantiateStreaming.resolved'), pool=only('pool.allReady');
    const fsBegin=only('begin.fsReady'),volumeStart=only('volume.openStart'),mounted=only('done.fsReady');
    const durations={};sample.intervalsMs=durations;
    const span=(label,start,end)=>{assert.ok(end>=start,label+' order');durations[label]=end-start;};
    span('imports to linked instance (stream includes network)',imports,linked);
    span('WASM response end to linked instance',sample.resources[0].end,linked);
    span('initial pool first dispatch to last ACK',only('pool.firstDispatch'),pool);
    span('linked instance to initial pool ready',linked,pool);
    span('pool ready to native export bindings ready',pool,only('done.wasmReady'));
    span('mount callback entry to mounted filesystem',fsBegin,mounted);
    span('volume open request to both handles observed open',volumeStart,volume[0].t);
    const endTimes=[];
    for (const name of ['base','certs','world','studev_bridge']) {
      const start=only('begin.installed:'+name),end=only('done.installed:'+name);
      span('pack callback to native ACK: '+name,start,end);endTimes.push(end);
    }
    span('filesystem mounted to final pack ACK',mounted,Math.max(...endTimes));
    span('final pack ACK to main call returned',Math.max(...endTimes),main);
    span('main call returned to first SDL swap',main,native); span('first SDL swap to native join',native,join);
    span('first SDL swap to first terrain',native,terrain);
    span('terrain and join to player-ready',Math.max(terrain,join),ready);
    if(tag==='cold') await p.goto('about:blank');
  }
  out.status='pass';await ctx.close();
} catch(error){out.status='fail';out.error=String(error);process.exitCode=1;}
finally{await writeFile(WORLD_OUT,JSON.stringify(out,null,2)+'\n');await browser.close();await server.close();console.log(out.status,WORLD_OUT,out.error??'');}
