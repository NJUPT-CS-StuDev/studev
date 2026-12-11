// Execute from scripts/smoke beside world-origin.mjs using the installed release.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { serveWorld } from './world-origin.mjs';
const env=process.env; const server=await serveWorld(resolve(env.WORLD_DIST ?? 'dist'),resolve('edgeone.json'));
const self=env.WORLD_PROXY ? {proxy:{server:env.WORLD_PROXY, bypass:'localhost,127.0.0.1'}} : {};
const browser=await chromium.launch({...self,headless:true,executablePath:env.WORLD_CHROMIUM,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const ctx=await browser.newContext({viewport:{width:1100,height:700},serviceWorkers:'allow',locale:'zh-CN'});
const report={version:browser.version(),release:await(await fetch(server.origin+'/world/release.json')).json(),scenarios:{}};
try {
 const p=await ctx.newPage();let seen=[];const failures=[];
 ctx.on('response',r=>{const u=new URL(r.url());if(u.origin===server.origin && u.pathname.startsWith('/world/'))seen.push({path:u.pathname,fromSW:r.fromServiceWorker(),status:r.status()})});
 ctx.on('requestfailed',r=>{if(failures.length<12)failures.push([new URL(r.url()).origin, r.failure()?.errorText]);});
 await ctx.addInitScript(()=>{ if(top===window){window.states=[];addEventListener('studev:world-state',e=>{if(['world-frame','player-ready','error'].includes(e.detail.type))window.states.push(e.detail);});} });
 // Loading the embedded route by itself must never opt a visitor into game downloads.
 await p.goto(server.origin+'/world/runtime/');assert.equal(seen.filter(r=>r.path.includes('/assets/')).length,0);
 const reg=await p.evaluate(async()=>{
   const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
   await Promise.race([navigator.serviceWorker.ready,new Promise((_,rej)=>setTimeout(()=>rej(Error('SW installation did not finish within 120 s')),120000))]);
   return registration.active?.scriptURL;
 });report.registration=reg;assert.ok(reg?.endsWith('/sw.js'));
 for(const state of ['coldWithActiveSW','returnWithActiveSW']){
  const pos=server.transfers.length;seen=[];
  await p.goto(server.origin+'/world/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.states.some(s=>s.type==='player-ready'||s.type==='error'),null,{timeout:90000});
  const frame=p.frames().find(f=>f.url().includes('/world/runtime/'));assert.ok(frame);
  const info=x=>x.evaluate(()=>({controlled:!!navigator.serviceWorker.controller,isolated:crossOriginIsolated}));
  const both=[await info(p),await info(frame)];assert.ok(both.every(s=>s.controlled&&s.isolated));
  const events=await p.evaluate(()=>window.states);assert.ok(events.some(s=>s.type==='world-frame'));
  const asset=server.transfers.slice(pos).filter(r=>r.path.endsWith('/luanti.wasm'));assert.ok(asset.length<=1);
  if(state==='coldWithActiveSW')assert.equal(asset.length,1);
  assert.ok(!seen.some(r=>r.fromSW)); report.scenarios[state]={both,events,wasm:asset,worldResponses:seen.length,servedBySW:seen.filter(r=>r.fromSW).length};
  await p.goto('about:blank');
 }
 report.status='pass';report.networkErrors=failures;
} catch(error){report.status='fail';report.error=String(error);process.exitCode=1}
finally{await writeFile(env.WORLD_OUT,JSON.stringify(report,null,2)+'\n');await browser.close();await server.close();}
