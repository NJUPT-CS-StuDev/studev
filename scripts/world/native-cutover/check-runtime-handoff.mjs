import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from '../../smoke/world-origin.mjs';

const [dist='dist', out='build/native-runtime-handoff'] = process.argv.slice(2);
const output = resolve(out);
await mkdir(output,{recursive:true});
const server = await serveWorld(resolve(dist),resolve('edgeone.json'));
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROME_BIN,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disk-cache-size=1048576']});
  const results=[];
  for(const [width,height] of [[800,360],[360,800]]) {
    const context=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true});
    await context.route('**/*',r=>new URL(r.request().url()).origin===server.origin?r.continue():r.abort());
    const page=await context.newPage(), client=await context.newCDPSession(page);
    page.setDefaultTimeout(12000); console.log(width,height,"open");
    let navigations=0;
    page.on('framenavigated',f=>{if(f===page.mainFrame()) navigations++;});
    const url=server.origin+'/world/next/?embed=app&shell=android&backend=webgl2';
    const response=await page.goto(url);
    assert.equal(response.status(),200);
    for(const key of ['cross-origin-opener-policy','cross-origin-embedder-policy','document-isolation-policy'])
      assert.equal((await response.allHeaders())[key],undefined,key);
    page.on("pageerror",error=>console.error(error.message));
    page.on("console",m=>{if(m.type()==="error")console.error(m.text());});
    const root=page.locator('[data-world-next]'), stick=page.locator('[data-world-stick]');
    const position=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
    const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
    await page.waitForFunction(()=>!!document.querySelector('[data-world-next]')?.dataset.eye);
    assert.equal(await page.locator('.web-back').isVisible(),false);
    assert.deepEqual(await root.locator('canvas').boundingBox(),{x:0,y:0,width,height});
    assert.ok((await page.locator('.toolbar').boundingBox()).x>=104);
    const {x,y,width:w,height:h}=await stick.boundingBox();
    const thumb={x:x+w/2,y:y+h*.19,id:1};
    const look={x:width*.64,y:height*.59,id:2};
    const moved=async p=>page.waitForFunction(([x,,z])=>{
      const [X,,Z]=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
      return Math.hypot(X-x,Z-z)>.16;
    },p,{timeout:12000});
    const touch=(type,...touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
    const start=await position();
    await touch('touchStart',thumb);
    await moved(start);
    const straight=await position();
    console.log(width,height,"hold moved");
    await touch('touchStart',thumb,look);
    await touch('touchMove',thumb,{...look,x:look.x+145});
    const afterTurn=await position();
    await moved(afterTurn);
    const turned=await position();
    console.log(width,height,"second pointer moved");
    const headings=[Math.atan2(straight[0]-start[0],start[2]-straight[2]),Math.atan2(turned[0]-afterTurn[0],afterTurn[2]-turned[2])];
    const angle=Math.abs(Math.atan2(Math.sin(headings[1]-headings[0]),Math.cos(headings[1]-headings[0])));
    assert.ok(angle>.45,`look changes heading while movement remains held: ${angle}`);
    await touch('touchEnd');
    const settle=async()=>{
      await page.waitForTimeout(200);
      const a=await position();
      await page.waitForTimeout(280);
      assert.ok(distance(a,await position())<.02,'horizontal input must be released');
      assert.equal(await stick.evaluate(e=>e.style.getPropertyValue('--stick-y')),'');
    };
    await settle();
    const beforeHide=await position();
    await touch('touchStart',thumb);
    await moved(beforeHide);
    const host=(active)=>page.evaluate(active=>window.dispatchEvent(new CustomEvent(
      'studev:world-visibility',{cancelable:true,detail:{active}})),active);
    assert.equal(await host(false),true,'input clear is not suspension acknowledgement');
    await settle();
    await touch('touchEnd');
    await host(true);
    await settle();
    await page.locator('[data-mode=overview]').click();
    assert.equal(await stick.isVisible(),false);
    await page.locator('[data-mode=walk]').click();
    await settle();
    assert.equal(await stick.isVisible(),true);
    assert.equal(navigations,1);
    assert.equal(page.url(),url);
    await page.screenshot({path:resolve(output,`${width}x${height}.png`)});
    results.push({width,height,backend:'webgl2',initialMeters:distance(start,straight),turnedMeters:distance(afterTurn,turned),
      headingDeltaRadians:angle,navigations,hostInputCleared:true,hostSuspensionAcknowledged:false});
    await context.close();
  }
  const context=await browser.newContext();
  const broken=await context.newPage();
  let blockedManifest=0;
  await broken.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin!==server.origin) return r.abort();
    if(url.pathname==='/world/next/assets/manifest.json'){
      blockedManifest++;
      return r.fulfill({status:503,body:'QA: no scene manifest'});
    }
    return r.continue();
  });
  const legacy=await fetch(server.origin+'/world/');
  assert.equal(legacy.status,200);
  assert.equal(legacy.headers.get('cross-origin-opener-policy'),'same-origin');
  assert.equal(legacy.headers.get('cross-origin-embedder-policy'),'require-corp');
  assert.equal(legacy.headers.get('document-isolation-policy'),'isolate-and-require-corp');
  await broken.goto(server.origin+'/world/next/?embed=app&backend=webgl2');
  await broken.waitForFunction(()=>document.querySelector('[data-status]')?.textContent === document.querySelector('[data-world-next]')?.dataset.failure);
  assert.equal(blockedManifest,1);
  const staticCanvasProbe=await broken.evaluate(()=>isSecureContext && !!document.querySelector('[data-world-next] canvas'));
  assert.equal(staticCanvasProbe,true,'current native probe accepts a canvas even after boot fails');
  assert.equal(await broken.locator('[data-world-next]').getAttribute('data-eye'),null);
  const receipt={touch:results,missingManifest:{status:503,staticCanvasProbe,rendered:false},legacyHeadersPreserved:true};
  await writeFile(resolve(output,'runtime-handoff.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(results));
} finally {
  await browser?.close();
  await server.close();
}
