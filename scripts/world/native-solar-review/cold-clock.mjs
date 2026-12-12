import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { serveWorld } from './world-origin.mjs';
const head=await serveWorld('dist','edgeone.json');
const results=[];
const out=process.env.SOLAR_COLD_OUTPUT;
await mkdir(out,{recursive:true});
const instant={day:Date.parse('2026-09-15T15:15:00+08:00'),night:Date.parse('2026-09-15T00:00:00+08:00')};
const area={x:0,y:0,width:480,height:270};
function diff(a,b) {
  let n=0;
  for(let i=0;i<a.length;i+=3) if(Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])))>8)n++;
  return n/(a.length/3);
}
try{
 for(const backend of ['webgl2','webgpu']){
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader',...(backend==='webgpu'?['--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan']:[])]});
  try {
    const errors=[];
    const open=async (zone,initial)=>{
      const page=await browser.newPage({viewport:{width:960,height:760},timezoneId:zone});
      page.on('pageerror',e=>errors.push(String(e)));
      await page.route('**/*',r=>r.request().url().startsWith(head.origin+'/')?r.continue():r.abort());
      await page.addInitScript(t=>{
        const RealDate=Date;
        window.controlTime=t;
        Date=class extends RealDate{constructor(...a){super(...(a.length?a:[window.controlTime]));}};
      },instant[initial]);
      assert.equal((await page.goto(head.origin+'/world/next/?camera=W1&backend='+backend)).status(),200);
      await page.addStyleTag({content:'.viewport{position:fixed!important;inset:0 auto auto 0!important;width:480px!important;height:270px!important}.toolbar,.directions{visibility:hidden!important}'});
      await page.waitForFunction(expected=>{
        const s=document.querySelector('[data-world-next]'), c=s.querySelector('canvas');
        const b=JSON.parse(s.dataset.blocks??'{}');
        return s.dataset.backend===expected&&s.dataset.eye&&c.width===480&&c.height===270&&b.pending===0&&b.loaded>0;
      },backend);
      return page;
    };
    const capture=async(page,tag)=>{
      await page.waitForTimeout(1650);
      const src=await page.screenshot({path:out+'/'+backend+'-'+tag+'.png',clip:area});
      return sharp(src).removeAlpha().raw().toBuffer();
    };
    let page=await open('Asia/Shanghai','night');
    const night=await capture(page,'night');
    await page.evaluate(t=>window.controlTime=t,instant.day);
    const after=await capture(page,'day-after-night');
    await page.close();
    page=await open('America/Los_Angeles','day');
    const fresh=await capture(page,'day-cold');
    await page.close();
    results.push({backend,nightVsDayAfter:diff(night,after),coldDayVsDayAfter:diff(fresh,after),errors});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
 }
 await writeFile(out+'/results.json',JSON.stringify(results,null,2)+'\n');
 console.log(JSON.stringify(results));
}finally{await head.close();}
