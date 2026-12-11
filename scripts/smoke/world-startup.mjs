// Cold or immediate return to the production static site on loopback. HTTP bodies are
// served unchanged. Fresh Chromium process per leg prevents cross-leg code-cache hits.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, devices } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';
const { WORLD_CHROMIUM, WORLD_DIST='dist', WORLD_PROFILE='desktop', WORLD_RTT_MS='0', WORLD_OUT, WORLD_RETURN='1' }=process.env;
assert.ok(WORLD_CHROMIUM && WORLD_OUT);
const server=await serveWorld(resolve(WORLD_DIST),resolve('edgeone.json'));
const browser=await chromium.launch({executablePath:WORLD_CHROMIUM,headless:true,
 args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const cdp=await browser.newBrowserCDPSession();
const glue=(await cdp.send('SystemInfo.getInfo')).gpu.auxAttributes.glRenderer;
const ctx=await browser.newContext({...WORLD_PROFILE==='desktop'?{viewport:{width:1100,height:700}}:devices['Pixel 7 landscape'], locale:'zh-CN',serviceWorkers:'block'});
await ctx.addInitScript(()=>{
 performance.setResourceTimingBufferSize(1024);
 if(window!==window.top) return;
 window.events=[]; window.addEventListener('studev:world-state', e=>{
   if(e.detail.type!=='progress' && !window.events.some(q=>q.type===e.detail.type&&q.phase===e.detail.phase))
     window.events.push({...e.detail,t:performance.now()});
 });
});
const page=await ctx.newPage();
const session=await ctx.newCDPSession(page);await session.send('Network.enable');
if(+WORLD_RTT_MS) await session.send('Network.emulateNetworkConditions',{offline:false,latency:+WORLD_RTT_MS,downloadThroughput:-1,uploadThroughput:-1});
const out={version:browser.version(),renderer:glue,profile:WORLD_PROFILE,rttMs:+WORLD_RTT_MS,release:await (await fetch(server.origin+'/world/release.json')).json(),dist:WORLD_DIST,trials:[]};
try{
 for(const tag of WORLD_RETURN==='1'?['cold','return']:['cold']){
  const start=server.transfers.length;
  await page.goto(server.origin+'/world/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.events.some(e=>e.type==='player-ready'||e.type==='error'),null,{timeout:90000});
  const top=await page.evaluate(()=>({origin:performance.timeOrigin,events:window.events}));
  assert.ok(top.events.some(e=>e.type==='world-frame'),'no native terrain frame');
  const frame=page.frames().find(f=>f.url().includes('/world/runtime/')); assert.ok(frame);
  const res=await frame.evaluate(()=>({origin:performance.timeOrigin,entries:performance.getEntriesByType('resource').map(r=>({path:new URL(r.name).pathname,
      initiator:r.initiatorType,start:r.startTime,end:r.responseEnd,transfer:r.transferSize,encoded:r.encodedBodySize}))}));
  const record={tag,events:top.events,frameStart:res.origin-top.origin,resources:res.entries.map(({start,end,...r})=>({...r,start:start+res.origin-top.origin,end:end+res.origin-top.origin})),
    transfers:server.transfers.slice(start).map(({path,status,bytes,startedAt,finishedAt})=>({path,status,bytes,start:startedAt-top.origin,end:finishedAt-top.origin}))};
  out.trials.push(record);console.log(tag,JSON.stringify(top.events.filter(e=>e.type!=='position')));
  if(tag==='cold'&&WORLD_RETURN==='1')await page.goto('about:blank');
 }
} finally {await writeFile(WORLD_OUT,JSON.stringify(out,null,2)+'\n');await browser.close();await server.close();}
