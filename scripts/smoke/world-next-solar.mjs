import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {serveWorld} from './world-origin.mjs';
const base=resolve(process.env.WORLD_NEXT_BASE_DIST??'/tmp/world-next-base-dist');
const head=resolve('dist');
const out=resolve(process.env.WORLD_NEXT_EVIDENCE??'/tmp/world-next-solar');
await mkdir(out,{recursive:true});
assert.deepEqual(await readFile(join(base,'world/next/assets/manifest.json')),await readFile(join(head,'world/next/assets/manifest.json')));
const hostBase=await serveWorld(base,join(base,'edgeone.json')),hostHead=await serveWorld(head,join(head,'edgeone.json'));
const fixed=new Date('2026-09-15T15:15:00+08:00');
const midnight=new Date('2026-09-15T00:00:00+08:00');
const elapsed=ms=>new Promise(r=>setTimeout(r,ms));
const settle=async page=>{await elapsed(1400);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));};
const tally=[];
let browser;
try{
 for(const backend of ['webgl2','webgpu']){
  const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
  if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args});
  const capture=async(page,file)=>{
   const canvas=page.locator('[data-world-next] canvas');
   assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[480,270]);
   return sharp(await page.screenshot({path:join(out,file+'.png'),clip:{x:0,y:0,width:480,height:270}})).removeAlpha().raw().toBuffer();
  };
  const compare=(a,b)=>{
    assert.equal(a.length,b.length);
    let pixels=0;
    for(let i=0;i<a.length;i+=3) if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>8) pixels++;
    return pixels/(a.length/3);
  };
  for(const id of ['W1','P4']){
   const byArm={};
   for(const [arm,server] of [['base',hostBase],['head',hostHead]]){
    const page=await browser.newPage({viewport:{width:960,height:760},timezoneId:arm==='base'?'UTC':'America/Los_Angeles'});
    const errors=[];
    page.on('pageerror', err=>errors.push(err.message));
    await page.route('**/*',r=>r.request().url().startsWith(server.origin+'/')?r.continue():r.abort());
    // Freeze calls to new Date() made by the scene, not CDP's timing,
    // layout observer, or the runner's Date.now()-based actionability.
    await page.addInitScript(value=>{
      const NativeDate=Date;
      window.__worldTestTime=value;
      window.Date=class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [window.__worldTestTime])); }
      };
    },fixed.getTime());
    assert.equal((await page.goto(server.origin+'/world/next/?camera='+id+'&backend='+backend)).status(),200);
    await page.addStyleTag({content:'.viewport{position:fixed!important;inset:0 auto auto 0!important;width:480px!important;height:270px!important}.toolbar,.directions{visibility:hidden!important}'});
    await page.locator('[data-backend='+backend+']').waitFor({timeout:30000});
    await settle(page);
    byArm[arm]=await capture(page,backend+'-'+id+'-'+arm);
    if(id==='W1'&&arm==='head'){
      await page.evaluate(time=>{window.__worldTestTime=time;},midnight.getTime());
      await settle(page);
      const night=await capture(page,backend+'-'+id+'-night');
      assert.ok(compare(byArm.head,night)>.05,'live clock must change daylight without reload');
      await page.evaluate(time=>{window.__worldTestTime=time;},fixed.getTime());
      await settle(page);
      const returned=await capture(page,backend+'-'+id+'-back');
      const roundtrip=compare(byArm.head,returned);
      assert.ok(roundtrip<.02,'returning to daylight must restore original lighting and shadows: '+roundtrip);
      const root=page.locator('[data-world-next]');
      const start=(await root.getAttribute('data-eye')).split(',').map(Number);
      await root.locator('canvas').focus();
      await page.keyboard.down('w');
      try {
       await page.waitForFunction(([x,,z])=>{
        const p=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return Math.hypot(p[0]-x,p[2]-z)>.05;
       },start,{timeout:15000});
      } finally{await page.keyboard.up('w');}
      tally.push({backend,nightDiff:compare(byArm.head,night),daylightRoundtripDiff:roundtrip,realInputMotion:true});
    }
    assert.deepEqual(errors,[]);
    await page.close();
   }
   tally.push({backend,id,whiteBalanceDiff:compare(byArm.base,byArm.head)});
  }
  await browser.close();browser=undefined;
 }
 await writeFile(join(out,'results.json'),JSON.stringify(tally,null,2)+'\n');
 console.log(JSON.stringify(tally));
}finally{await browser?.close(); await hostBase.close();await hostHead.close();}
