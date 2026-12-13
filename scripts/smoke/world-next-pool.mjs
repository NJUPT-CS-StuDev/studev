import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const backend=process.env.WORLD_NEXT_BACKEND;
assert.ok(backend==='webgl2'||backend==='webgpu');
const out=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out);
const scenario=process.env.WORLD_NEXT_SCENARIO??'pool';
assert.ok(['pool','gate','P4','P4-stairs'].includes(scenario));
const changedSource=process.env.WORLD_NEXT_CHANGED_SOURCE==='1';
const invalid=process.env.WORLD_NEXT_INVALID_COLLISION;
assert.ok(!invalid || (changedSource && ['missing','empty-water','wrong-water','crossed-ring'].includes(invalid)));

assert.ok(!changedSource || scenario==='pool','source-change fixture only runs the short pool regression');
const dir=process.env.WORLD_NEXT_DIST??'dist';
const manifest=JSON.parse(await readFile(join(dir,'world/next/assets/manifest.json'),'utf8'));
assert.equal(manifest.ground_source,'40b97ec6d68538f3152b9eef818d354e82c1c848');
const fixtureSource=changedSource ? 'c'.repeat(40) : manifest.ground_source;
const fixture=structuredClone({...manifest,ground_source:fixtureSource,source_commit:fixtureSource});
if (invalid==='missing') delete fixture.collision_authoring;
if (invalid==='empty-water') fixture.collision_authoring.nonwalkable_water={};
if (invalid==='wrong-water') {
  const [water]=Object.values(fixture.collision_authoring.nonwalkable_water);
  fixture.collision_authoring.nonwalkable_water={unrelated:water};
}
if (invalid==='crossed-ring') {
  const [water]=Object.values(fixture.collision_authoring.nonwalkable_water);
  water.plan.coordinates=[[[0,0],[5,4],[0,4],[3,0],[0,0]]];
}
let sourceServed='';
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if (backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
await mkdir(out,{recursive:true});
const site=await serveWorld(dir,'edgeone.json');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
const page=await browser.newPage({viewport:{width:480,height:300},serviceWorkers:'block'});
const errors=[],external=[],record=[];
let release, held=false, rendered=false;
const pause=new Promise(resolve=>release=resolve);
try {
  await page.route('**/*',async route=>{
    const url=route.request().url();
    if (!url.startsWith(site.origin+'/')) { external.push(url); return route.abort(); }
    if (new URL(url).pathname==='/world/next/assets/manifest.json') {
      sourceServed=fixtureSource;
      if (changedSource) return route.fulfill({json:fixture});
    }
    if(scenario==='pool' && url.endsWith('/south-gate.glb')) {held=true; await pause; rendered=true;}
    return route.continue();
  });
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{
    if(msg.type()==='error' && !external.includes(msg.location().url)) errors.push(msg.text());
  });
  const response=await page.goto(site.origin+'/world/next/?backend='+backend+
    (scenario.startsWith('P4')?'&camera=P4':'&start=south-gate'));
  assert.equal(response.status(),200);
  if (invalid) {
    const expected={
      missing:'Missing authored gate collision',
      'empty-water':'Missing authored gate basin',
      'wrong-water':'Missing authored gate basin',
      'crossed-ring':'Self-intersecting collision ring',
    }[invalid];
    await page.waitForFunction(()=>{
      const root=document.querySelector('[data-world-next]'), status=root.querySelector('[data-status]');
      return !status.hidden && status.textContent===root.dataset.failure;
    },{},{timeout:60000});
    assert.equal(await page.locator('[data-world-next]').getAttribute('data-backend'),null);
    assert.equal(sourceServed,fixtureSource);
    assert.ok(errors.some(error=>error.includes(expected)),JSON.stringify(errors));
    assert.equal(held,false,'bad declaration must not request the fallback gate mesh');
    const receipt={invalid,sourceServed,backend,expected,held,errors};
    await writeFile(join(out,'reject.json'),JSON.stringify(receipt,null,2)+'\n');
    console.log(JSON.stringify(receipt));
  } else {
  await page.locator('[data-backend="'+backend+'"]').waitFor({timeout:60000});
  assert.equal(sourceServed,fixtureSource);
  const root=page.locator('[data-world-next]'), canvas=root.locator('canvas');
  const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
  const initial=await eye();
  await canvas.focus();
  await page.evaluate(()=>{
    const subject=document.querySelector('[data-world-next]');
    window.framesOfWalk=[];
    window.keysOfWalk=[];
    for (const type of ['keydown','keyup']) addEventListener(type,e=>{
      window.keysOfWalk.push({type,key:e.key,trusted:e.isTrusted,t:performance.now()});
    },true);
    function frame(t){
      if(subject.dataset.eye)window.framesOfWalk.push([t,...subject.dataset.eye.split(',').map(Number)]);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  async function press(key,axis,target,label,ms=180000){
    const before=await eye();
    const sign=Math.sign(target-before[axis]);
    if (!sign) return;
    await page.keyboard.down(key);
    try {
      await page.waitForFunction(({axis,target,sign})=>{
        const p=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return sign*(p[axis]-target)>=0;
      },{axis,target,sign},{timeout:ms});
    } finally { await page.keyboard.up(key); }
    const end=await eye();record.push({label,key,before,end}); console.log(JSON.stringify({scenario,backend,label,end}));
  }
  async function hold(key,ms,label) {
    const before=await eye();
    await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key);
    const end=await eye(); record.push({label,key,before,end});console.log(JSON.stringify({scenario,backend,label,end}));
    return end;
  }
  if (scenario==='pool') {
    assert.ok(held && !rendered,'first ready while the appearance response is withheld');
    await press('w',2,821.2,'west approach');
    const before=await eye();
    const end=await hold('d',6500,'probe the pool with GLB held');
    assert.ok(end[0]>before[0]+.65 && end[0]<50.12, JSON.stringify({before,end}));
    assert.ok(end[1]>-14.99,'must not fall or gain support from a plane inside the pool');
    release();
    await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks).loaded>=1);
    await canvas.screenshot({path:join(out,backend+'-pool.png')});
    const after=await hold('d',3500,'repeat after the visual mesh streams in');
    assert.ok(Math.hypot(after[0]-end[0],after[2]-end[2])<.09);
    assert.ok(after[1]>-14.99);
  } else if(scenario==='gate'){
    await press('w',2,794.2,'west of pool');
    await press('d',0,53.9,'align dry passage');
    await press('w',2,708.5,'through opening',300000);
    await canvas.screenshot({path:join(out,backend+'-opening.png')});
    await press('s',2,794.4,'return through opening',300000);
    await press('a',0,48.5,'return west of pool');
    await press('s',2,828.3,'return to spawn');
    assert.ok(Math.hypot((await eye())[0]-initial[0],(await eye())[2]-initial[2])<.35);
  } else if(scenario==='P4-stairs') {
    await press('a',0,49,'set west approach');
    await press('w',2,195.5,'reach western staircase',360000);
    await press('d',0,49,'reach lower landing');
    const below=await eye();
    await press('d',0,64.95,'climb stairs',150000);
    const above=await eye();
    assert.ok(above[1]-below[1]>4.5,JSON.stringify({below,above}));
    await canvas.screenshot({path:join(out,backend+'-P4-stairs.png')});
  } else {
    await hold('w',5500,'original library start');
    assert.ok(Math.hypot((await eye())[0]-initial[0],(await eye())[2]-initial[2])>.3);
    await canvas.screenshot({path:join(out,backend+'-P4.png')});
  }
  assert.deepEqual(errors,[]);
  }
} finally {
  const data=await page.evaluate(()=>({frames:window.framesOfWalk,keys:window.keysOfWalk})).catch(()=>({}));
  const failure={backend,scenario,sourceServed,changedSource,records:record,external,errors,held,rendered,...data};
  if (data.keys) assert.ok(data.keys.every(event=>event.trusted));
  await writeFile(join(out,backend+'-'+scenario+'.json'),JSON.stringify(failure,null,2)+'\n');
  release();
  await browser.close();
  await site.close();
}
