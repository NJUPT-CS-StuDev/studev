import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

// Test-only flat adjacent strips around the released South Gate spawn.
// The original gate collision/GLBs are unchanged. Not a new map archive.
const dist=process.env.WORLD_NEXT_DIST??'dist', out=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out);
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const original=JSON.parse(await readFile(join(dist,'world/next/assets/manifest.json'),'utf8'));
const real=process.env.WORLD_NEXT_REAL_SEAM==='1';
const [x,,z]=original.preview_starts['south-gate'].position;
const axis=real?2:0, key=real?'w':'d';
const edge=real?896:x+1;
const mesh=(w,e)=>JSON.stringify({
  schema:'world-three-context/v1',positions_enu:[w,-z+4,-16.5,e,-z+4,-16.5,e,-z-4,-16.5,w,-z-4,-16.5],
  groups:[{id:'ground-fixture',color:'#b4ab98',support:true,indices:[0,2,1,0,3,2]}],
});
const a=mesh(x-6,edge), b=mesh(edge,x+6);
const path='/world/next/assets/';
const late=real?'terrain/0_7.json':'fixture-terrain.json';
const ref=(file,body)=>({file,bytes:Buffer.byteLength(body),sha256:createHash('sha256').update(body).digest('hex')});
const patched=real ? {...original,preview_starts:{...original.preview_starts,'seam-test':{
  position:[42,-13.96,894.8],target:[42,-13.96,895.8],vfov:65,
}}} : {...original,context:ref('ground.json',a),chunks:[...original.chunks,{
  ...ref(late,b),kind:'terrain',bounds:[edge,z-4,x+6,z+4],
}]};
await mkdir(out,{recursive:true});
const site=await serveWorld(dist,'edgeone.json');
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
const errors=[];
let unblock;
const wait=new Promise(resolve=>unblock=resolve);
let requested=0;
try {
  const page=await browser.newPage({viewport:{width:640,height:400},serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview:')) errors.push(m.text());});
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==site.origin) return r.abort();
    if(url.pathname===path+'manifest.json') return r.fulfill({json:patched});
    if(!real && url.pathname===path+'ground.json') return r.fulfill({body:a,contentType:'application/json'});
    if(url.pathname===path+late) {
      requested++;
      await wait;
      return real ? r.continue() : r.fulfill({body:b,contentType:'application/json'});
    }
    return r.continue();
  });
  await page.goto(site.origin+'/world/next/?backend='+backend+'&start='+(real?'seam-test':'south-gate'),{waitUntil:'domcontentloaded'});
  const root=page.locator('[data-world-next]');
  const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
  await page.locator('[data-backend='+backend+']').waitFor({timeout:60000});
  const initial=await eye();
  assert.equal(requested,1);
  await root.locator('canvas').focus();
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(({edge,axis})=>Number(document.querySelector('[data-world-next]').dataset.eye.split(',')[axis])>=edge-.315,
      {edge,axis},{timeout:30000});
    await page.waitForTimeout(900);
    const before=await eye();
    assert.ok(before[axis]>edge-.32 && before[axis]<edge-.28);
    assert.ok(Math.abs(before[1]-initial[1])<(real?.1:.04));
    unblock();
    await page.waitForFunction(({edge,axis})=>Number(document.querySelector('[data-world-next]').dataset.eye.split(',')[axis])>edge+.16,
      {edge,axis},{timeout:30000});
    const after=await eye();
    assert.ok(Math.abs(after[1]-initial[1])<(real?.1:.04));
    assert.equal(requested,1);
    assert.deepEqual(errors,[]);
    const receipt={backend,fixture:!real,terrainAsset:late,readyBeforeTile:true,terrainRequests:requested,edge,initial,before,after};
    await writeFile(join(out,backend+'.json'),JSON.stringify(receipt,null,2)+'\n');
    console.log(JSON.stringify(receipt));
  } finally {await page.keyboard.up(key);}
} finally {
  unblock();
  await browser.close();
  await site.close();
}
