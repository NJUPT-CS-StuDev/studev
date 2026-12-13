import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const {WORLD_NEXT_DIST:next,WORLD_NEXT_BASE_DIST:base,WORLD_NEXT_EVIDENCE:out,CHROME_BIN} = process.env;
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const scope=process.env.WORLD_NEXT_SCOPE??'all';
assert.ok(next && base && out && CHROME_BIN && ['webgl2','webgpu'].includes(backend));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash='cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be';
const assets='world/next/assets';
const sources={main:base,candidate:next};
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu')args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const pack=JSON.parse(await readFile(join(next,assets,'manifest.json'),'utf8'));
const verified=[];
for(const dir of Object.values(sources)){
  const manifest=await readFile(join(dir,assets,'manifest.json'));
  assert.equal(sha(manifest),hash);
  const ground=await readFile(join(dir,assets,pack.context.file));
  assert.equal(sha(ground),pack.context.sha256);
  verified.push({manifest:sha(manifest),ground:sha(ground)});
}
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:CHROME_BIN,headless:true,args});
const results=[];
const receipt=()=> writeFile(join(out,'receipt.json'),JSON.stringify({verified,backend,version:browser.version(),results},null,2)+'\n');
const rootSelector='[data-world-next][data-backend="'+backend+'"]';
const assess=(v,p)=>[...v].sort((a,b)=>a-b)[Math.ceil(v.length*p)-1];

async function run(label,scenario,pair) {
  const row={label,scenario,pair,errors:[]};
  results.push(row);
  const site=await serveWorld(sources[label],'edgeone.json');
  const dims=scenario==='perf'?{width:640,height:400}:{width:480,height:300};
  const page=await browser.newPage({viewport:dims,serviceWorkers:'block'});
  const errors=row.errors;
  const root=page.locator(rootSelector),canvas=root.locator('canvas');
  let held=false;
  let markHeld;
  const requested=new Promise(r=>markHeld=r);
  let release;
  const wait=new Promise(r=>release=r);
  const eye=async()=>(await root.getAttribute('data-eye')).split(',').map(Number);
  const frames=n=>page.evaluate(n=>new Promise(resolve=>{
    const times=[];
    function tick(t){ times.push(t); if(times.length>=n)resolve(times); else requestAnimationFrame(tick); }
    requestAnimationFrame(tick);
  }),n);
  async function move(key,axis,target) {
    const before=await eye(),sign=Math.sign(target-before[axis]);
    if(!sign)return before;
    await canvas.focus();
    await page.keyboard.down(key);
    try{
      await page.waitForFunction(({axis,target,sign})=>sign*(+document.querySelector('[data-world-next]').dataset.eye.split(',')[axis]-target)>=0,{axis,target,sign},{timeout:180000});
    }finally{await page.keyboard.up(key);}
    return eye();
  }
  try{
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
    await page.addInitScript(()=> {
      window.trustedWorldKeys=[];
      addEventListener('keydown',e=>window.trustedWorldKeys.push(e.isTrusted),true);
    });
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==site.origin)return route.abort();
      if(scenario==='pool'&&url.pathname.endsWith('/south-gate.glb')){held=true;markHeld();await wait;}
      return route.continue();
    });
    const start=scenario==='pool'?'south-gate':'library';
    assert.equal((await page.goto(site.origin+'/world/next/?backend='+backend+'&start='+start,{waitUntil:'domcontentloaded'})).status(),200);
    await root.waitFor({timeout:90000});
    const p=pack.preview_starts[start].position;
    row.spawn=await eye();
    assert.ok(Math.hypot(row.spawn[0]-p[0],row.spawn[2]-p[2])<.001);
    if(start==='library')assert.equal(await root.getAttribute('data-riser-paint'),'36');
    if(scenario==='pool'){
      await Promise.race([requested,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Gate model not requested')),30000).unref())]);
      assert.ok(held);
      row.approach=await move('w',2,821.2);
      await move('d',0,49.7);
      const pushes=async()=>{
        await canvas.focus();
        await page.keyboard.down('d');
        try{await frames(22);}finally{await page.keyboard.up('d');}
        return eye();
      };
      row.beforeGateMesh=await pushes();
      assert.ok(row.beforeGateMesh[0]<50.12 && row.beforeGateMesh[1]>-14.99);
      const arrived=page.waitForResponse(r=>r.url().endsWith('/south-gate.glb')&&r.ok());
      release();
      await arrived;
      await frames(5);
      row.afterGateMesh=await pushes();
      assert.ok(Math.hypot(row.beforeGateMesh[0]-row.afterGateMesh[0],row.beforeGateMesh[2]-row.afterGateMesh[2])<.09);
      assert.ok(row.afterGateMesh[1]>-14.99);
    } else if(scenario==='library'){
      await canvas.screenshot({path:join(out,label+'-library-ready.png'),timeout:60000});
      row.walkback=await move('s',0,39.72);
      await frames(3);
      await canvas.screenshot({path:join(out,label+'-library-walkback.png'),timeout:60000});
      row.lower=await move('w',0,49.25);
      row.upper=await move('w',0,64.95);
      assert.ok(row.upper[1]-row.lower[1]>4.5,JSON.stringify(row));
      await canvas.screenshot({path:join(out,label+'-library-upper.png'),timeout:60000});
      row.beforeSurvey=await eye();
      await page.locator('[data-mode=overview]').click();
      await page.waitForFunction(()=>document.querySelector('[data-world-next]').dataset.overviewLayers==='geometry',null,{timeout:60000});
      await frames(6);
      await page.locator('[data-mode=walk]').click();
      await frames(3);
      row.afterSurvey=await eye();
      assert.ok(Math.hypot(...row.beforeSurvey.map((x,i)=>x-row.afterSurvey[i]))<.025);
      row.resumed=await move('s',0,row.afterSurvey[0]-.15);
    }else{
      await page.waitForFunction(()=> {
        const d=document.querySelector('[data-world-next]').dataset;
        const b=JSON.parse(d.blocks??'{}');
        return b.loaded>=20 && b.pending===0 && b.failed===0;
      },null,{timeout:120000});
      await canvas.focus();
      await frames(4);
      const begin=await eye();
      await page.keyboard.down('s');
      let times;
      try{times=await frames(33);}finally{await page.keyboard.up('s');}
      const intervals=times.slice(1).map((t,i)=>t-times[i]);
      row.intervals=intervals;
      row.frameMs={p50:assess(intervals,.5),p95:assess(intervals,.95),max:Math.max(...intervals)};
      row.walkMetres=Math.abs((await eye())[0]-begin[0]);
      assert.ok(row.walkMetres>.3);
    }
    const state=JSON.parse(await root.getAttribute('data-blocks'));
    row.blocks=state;
    assert.equal(state.failed,0);
    const keys=await page.evaluate(()=>window.trustedWorldKeys);
    assert.ok(keys.length && keys.every(Boolean));
    assert.deepEqual(errors,[]);
  }catch(e){ row.failure=String(e); throw e; }
  finally{release(); await receipt(); await page.close();await site.close();}
  console.log(JSON.stringify(row));
}
try{
  const walkLabels=(process.env.WORLD_NEXT_WALK_LABELS??'main,candidate').split(',');
  assert.ok(walkLabels.every(label=>Object.hasOwn(sources,label)));
  if(scope==='all'||scope==='walk')for(const label of walkLabels)for(const scenario of ['pool','library'])await run(label,scenario,0);
  if(scope==='all'||scope==='perf'){
    const pairs=Number(process.env.WORLD_NEXT_PAIRS??'4');
    assert.ok(Number.isInteger(pairs)&&pairs>=2);
    for(let pair=0;pair<pairs;pair++)
      for(const label of pair%2 ? ['candidate','main'] : ['main','candidate'])await run(label,'perf',pair+1);
  }
}finally{await browser.close();}
