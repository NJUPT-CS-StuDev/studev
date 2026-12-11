// Final integrated, disposable clean context; native confirmed reset is deliberately NOT pressed.
import {chromium,devices} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';
import {createHash} from 'node:crypto';import {resolve,join} from 'node:path';import {mkdir,writeFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const dest=resolve(process.env.WORLD_EVIDENCE_DIR||'artifacts/world-pause-confirm');await mkdir(dest,{recursive:true});
const server=await serveWorld(resolve(process.env.WORLD_DIST),resolve(process.env.WORLD_EDGE_CONFIG||'edgeone.json'));
const browser=await chromium.launch({executablePath:process.env.WORLD_CHROMIUM,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const report={release:await(await fetch(server.origin+'/world/release.json')).json(),browser:browser.version(),actions:[],errors:[]};
assert.equal(report.release.engine,process.env.WORLD_ENGINE,'exact approved candidate SHA');
report.engineFiles={};for(const f of ['launcher.js','luanti.js','luanti.wasm']){
const response=await fetch(server.origin+'/world/assets/'+report.release.engine+'/'+f);assert.equal(response.status,200);
const data=Buffer.from(await response.arrayBuffer());report.engineFiles[f]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};}
const ctx=await browser.newContext({...devices['Pixel 7'],locale:'zh-CN',serviceWorkers:'block'});await ctx.addInitScript(()=>{if(top===window){window.events=[];addEventListener('studev:world-state',e=>{if(e.detail.type!=='progress')events.push({...e.detail,t:performance.now()})});}});
const page=await ctx.newPage();page.on('pageerror',e=>report.errors.push(String(e)));
async function shot(name){const cdp=await ctx.newCDPSession(page);const r=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});await writeFile(join(dest,name+'.png'),Buffer.from(r.data,'base64'));await cdp.detach();console.log('captured '+name);}
try{
await page.goto(server.origin+'/world/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>events.some(e=>e.type==='player-ready'),null,{timeout:120000});
const frame=page.frameLocator('iframe[data-world-engine]'),c=frame.locator('#canvas'),b=frame.locator('#campus_pause_touch');let box=await c.boundingBox(),bounds=await b.boundingBox();report.geometry={box,bounds};
report.supported=await b.evaluate(()=>typeof studevResetSupported==='function' && studevResetSupported());assert.equal(report.supported,true,'real storage must provide supported one-shot, never injected');
const originBefore=await page.evaluate(()=>performance.timeOrigin);
const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height/2+box.width*.039);
await b.tap({timeout:9500});report.actions.push('tap native trigger');await page.waitForTimeout(4200);
await page.touchscreen.tap(x,y);report.actions.push({action:'tap reset entry only',x,y});await page.waitForTimeout(9500);await shot('portrait-confirm');
await page.waitForTimeout(2600);await shot('portrait-confirm-settled');
const cy=Math.round(box.y+box.height/2+box.width*.184);await page.touchscreen.tap(x,cy);report.actions.push({action:'tap native cancel',x,y:cy});
await page.waitForTimeout(4600);await shot('portrait-after-cancel');await page.waitForTimeout(2200);await shot('portrait-after-cancel-settled');report.final=await page.evaluate(()=>events);report.sameDocument=(await page.evaluate(()=>performance.timeOrigin))===originBefore; assert.equal(report.sameDocument,true,'cancel must not navigate');report.result='captured; visual verification required';
} catch(e){report.result='failed';report.error=String(e);process.exitCode=1;}
finally{await writeFile(join(dest,'receipt.json'),JSON.stringify(report,null,2)+'\n');await browser.close();await server.close();}
