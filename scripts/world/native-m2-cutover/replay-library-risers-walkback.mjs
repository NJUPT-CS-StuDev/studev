import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {serveWorld} from '../../smoke/world-origin.mjs';

const out=process.env.WORLD_NEXT_EVIDENCE;
const digest=p=>createHash('sha256').update(p).digest('hex');
await mkdir(out,{recursive:true});
const packRaw=await readFile('dist/world/next/assets/manifest.json');
assert.equal(digest(packRaw),'cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be');
const spawn=JSON.parse(packRaw).preview_starts.library;
assert.deepEqual(spawn.position,[56.16,-11.87,193]);
const site=await serveWorld('dist','edgeone.json');
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu')args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
try {
  const page=await browser.newPage({viewport:{width:1200,height:540},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
  const received=page.waitForResponse(r=>r.url()===site.origin+'/world/next/assets/manifest.json'&&r.status()===200);
  assert.equal((await page.goto(site.origin+'/world/next/?start=library&backend='+backend,{waitUntil:'domcontentloaded'})).status(),200);
  assert.equal(digest(await (await received).body()),digest(packRaw));
  const root=page.locator('[data-world-next][data-backend='+backend+']'),canvas=root.locator('canvas');
  await root.waitFor({timeout:60000});
  assert.equal(await root.getAttribute('data-riser-paint'),'36');
  const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
  const start=await eye();
  assert.ok(Math.hypot(start[0]-56.16,start[2]-193)<.001);
  await page.evaluate(()=>{window.observedKeys=[];for(const t of ['keydown','keyup'])window.addEventListener(t,e=>{if(e.key==='s')window.observedKeys.push({type:t,trusted:e.isTrusted});},true);});
  await canvas.focus();
  const result={backend,viewport:[1200,540],start,manifest:digest(packRaw),shots:[],errors};
  const save=async label=>{
    const point=await eye();
    const bytes=await canvas.screenshot({path:out+'/'+label+'.png',timeout:60000});
    const sha=digest(bytes);
    result.shots.push({label,point,sha,blocks:JSON.parse(await root.getAttribute('data-blocks'))});
    result.keys=await page.evaluate(()=>window.observedKeys);
    await writeFile(out+'/receipt.json',JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result.shots.at(-1)));
  };
  await save('start');
  for(const target of (process.env.RISER_WALK_E??'39.8').split(',').map(Number)){
    try{
      await page.keyboard.down('s');
      const progress=setInterval(()=>void eye().then(p=>console.log('walkback position',p)).catch(()=>{}),15000);
      try{
        await page.waitForFunction(expected=>Number(document.querySelector('[data-world-next]').dataset.eye.split(',')[0])<=expected,target,{timeout:300000});
      }finally{clearInterval(progress);await page.keyboard.up('s');}
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await save('after-s-'+target);
    }catch(e){
      await save('stop-after-s-'+target);
      throw e;
    }
  }
  assert.ok(result.keys.some(e=>e.type==='keydown'&&e.trusted));
  assert.ok(result.keys.some(e=>e.type==='keyup'&&e.trusted));
  assert.ok(result.shots.at(-1).point[0]<start[0]-10);
  assert.ok(result.shots.every(s=>Math.abs(s.point[2]-start[2])<.15));
  assert.deepEqual(errors,[]);
}finally{await browser.close();await site.close();}
