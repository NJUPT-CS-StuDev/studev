import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { serveWorld } from './world-origin.mjs';

const out = resolve(process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-immersive');
const base = resolve(process.env.WORLD_NEXT_BASE_DIST ?? '/tmp/world-next-base-dist');
const head = resolve('dist');
await mkdir(out,{recursive:true});
const baseServer = await serveWorld(base,join(base,'edgeone.json'));
const headServer = await serveWorld(head,join(head,'edgeone.json'));
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const outcome = {views:[], controls:[]};
try {
  // Freeze both aspect and eye before comparing pixels; fullscreen framing is tested separately.
  assert.deepEqual(await readFile(join(base,'world/next/assets/manifest.json')),
    await readFile(join(head,'world/next/assets/manifest.json')));
  const pageAt = async (server, opts, query) => {
    const page = await browser.newPage(opts);
    await page.route('**/*', r => r.request().url().startsWith(server.origin+'/') ? r.continue() : r.abort());
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const ready = await page.goto(server.origin+'/world/next/?backend=webgl2&'+query);
    assert.equal(ready.status(),200);
    const root = page.locator('[data-world-next]');
    const canvas = root.locator('canvas');
    return {page,root,canvas,errors,
      eye:async ()=>(await root.getAttribute('data-eye')).split(',').map(Number)};
  };
  const rend = async ({page,canvas}) => {
    await page.locator('[data-backend=webgl2]').waitFor({timeout:45000});
    await canvas.evaluate(el=>new Promise(resolve=> requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(el.width)))));
  };
  const pixels = async png => sharp(png).removeAlpha().raw().toBuffer();
  const changed = (a,b) => {
    assert.equal(a.length,b.length);
    let count=0;
    for(let i=0;i<a.length;i+=3) if(Math.abs(a[i]-b[i])>8 || Math.abs(a[i+1]-b[i+1])>8 || Math.abs(a[i+2]-b[i+2])>8) count++;
    return count/(a.length/3);
  };
  for (const camera of ['W1','P4']) {
    const frames = [];
    for (const [name,server] of [['base',baseServer],['immersive',headServer]]) {
      const view = await pageAt(server,{viewport:{width:960,height:760}},'camera='+camera);
      await view.page.addStyleTag({content:'.viewport { position:fixed!important; inset:0 auto auto 0!important; width:480px!important; height:270px!important } .toolbar,.directions { visibility:hidden!important }'});
      await rend(view);
      assert.deepEqual(await view.canvas.evaluate(el=>[el.width,el.height]),[480,270]);
      frames.push({eye:await view.eye(),pixel:await pixels(await view.canvas.screenshot({path:join(out,camera+'-'+name+'.png')}))});
      assert.deepEqual(view.errors,[]);
      await view.page.close();
    }
    const eyeDeltaM = Math.hypot(...frames[0].eye.map((n,i)=>n-frames[1].eye[i]));
    const pixelFraction = changed(frames[0].pixel,frames[1].pixel);
    assert.ok(eyeDeltaM < .001);
    assert.ok(pixelFraction <= .01,'Same-eye scene changed for '+camera+': '+pixelFraction);
    outcome.views.push({camera,eyeDeltaM,pixelFraction});
  }
  for (const [tag,width,height,mobile,embed,dpr] of [
    ['desktop',1440,900,false,false,1],
    ['touch',411,740,true,false,2],
    ['webview-box',411,740,true,true,2],
  ]) {
    const opts = {viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:dpr};
    const view = await pageAt(headServer,opts,embed?'embed=app':'');
    const {page,root,canvas,eye,errors}=view;
    if (embed) {
      // Reproduce a bad site viewport unit, not a literal 50px WebView host.
      await page.addStyleTag({content:'body:has(> main.main-fill) {height:50px;min-height:50px}'});
    }
    await rend(view);
    await page.waitForFunction(({width,height,dpr})=>{
      const el=document.querySelector('[data-world-next] canvas');
      return el.width===Math.floor(width*Math.min(devicePixelRatio,1.5)) &&
        el.height===Math.floor(height*Math.min(devicePixelRatio,1.5)) && devicePixelRatio===dpr;
    },{width,height,dpr});
    const sizes = await canvas.evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {css:[x,y,width,height],buffer:[el.width,el.height],
        doc:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
        nav:[...document.querySelectorAll('.site-header,.phone-tabs,.site-footer')].filter(e=>e.getClientRects().length).length};
    });
    assert.deepEqual(sizes.css,[0,0,width,height]);
    assert.deepEqual(sizes.doc,[width,height]);
    assert.equal(sizes.nav,0);
    const box = await page.locator('[data-mode=overview]').boundingBox();
    assert.ok(box && box.height>=44);
    const help = root.locator('[data-world-next-help]');
    const credits = root.locator('[data-world-next-credits]');
    await help.locator('summary').click();
    assert.equal(await help.locator('p').isVisible(),true);
    await credits.locator('summary').click();
    assert.equal(await help.locator('p').isVisible(),false);
    assert.equal(await credits.locator('ul a').count(),3);
    await credits.locator('summary').click();
    const initial = await eye();
    if (mobile) {
      const w = await page.locator('[data-key=w]').boundingBox();
      assert.ok(w && w.height>=44 && w.y+w.height<=height);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:w.x+w.width/2,y:w.y+w.height/2}]});
      try { await page.waitForFunction(([x,,z])=>{
        const p = document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return Math.hypot(p[0]-x,p[2]-z)>.25;
      },initial,{timeout:20000}); }
      finally { await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await cdp.detach(); }
    } else {
      await canvas.focus();
      await page.keyboard.down('w');
      try { await page.waitForFunction(([x,,z])=>{
        const p = document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return Math.hypot(p[0]-x,p[2]-z)>.25;
      },initial,{timeout:20000}); }
      finally { await page.keyboard.up('w'); }
    }
    const moved = await eye();
    const before = await pixels(await canvas.screenshot());
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:width*.52,y:height*.48}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:width*.62,y:height*.48}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await cdp.detach();
    } else {
      await page.mouse.move(width*.52,height*.48);
      await page.mouse.down();
      await page.mouse.move(width*.62,height*.48,{steps:3});
      await page.mouse.up();
    }
    const turned = await pixels(await canvas.screenshot({path:join(out,tag+'-walk.png')}));
    const turnedFraction = changed(before,turned);
    assert.ok(turnedFraction>.02,'Dragging exposed scene must rotate the view');
    const beforeOverview = await eye();
    await root.locator('[data-mode=overview]').click();
    assert.equal(await root.getAttribute('data-view-mode'),'overview');
    await canvas.screenshot({path:join(out,tag+'-overview.png')});
    await root.locator('[data-mode=walk]').click();
    const returned = await eye();
    const returnDeltaM = Math.hypot(...beforeOverview.map((n,i)=>n-returned[i]));
    assert.ok(returnDeltaM<.03);
    assert.deepEqual(errors,[]);
    outcome.controls.push({tag,...sizes,movedM:Math.hypot(moved[0]-initial[0],moved[2]-initial[2]),turnedFraction,returnDeltaM});
    await page.close();
  }
  await writeFile(join(out,'results.json'),JSON.stringify(outcome,null,2)+'\n');
  console.log(JSON.stringify(outcome));
} finally {
  await browser.close();
  await baseServer.close();
  await headServer.close();
}
