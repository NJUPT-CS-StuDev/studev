import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const dist=process.env.WORLD_NEXT_DIST??'dist';
const baseline=process.env.WORLD_NEXT_BASE_DIST;
const out=process.env.WORLD_NEXT_EVIDENCE;
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const required=(process.env.WORLD_NEXT_STARTS??'south-gate,library,teaching-area,meiyuan').split(',');
const repeats=Number(process.env.WORLD_NEXT_REPEATS??'3');
assert.ok(out && Number.isInteger(repeats) && repeats>0);
const root='[data-world-next]';
const readManifest=async path=>{
  const raw=await readFile(join(path,'world/next/assets/manifest.json'));
  return {data:JSON.parse(raw),sha256:createHash('sha256').update(raw).digest('hex')};
};
const candidatePack=await readManifest(dist);
for(const id of required) assert.ok(candidatePack.data.preview_starts?.[id],'missing published start '+id);
await mkdir(out,{recursive:true});
const candidate=await serveWorld(dist,'edgeone.json');
const base=baseline ? await serveWorld(baseline,'edgeone.json') : null;
const basePack=baseline ? await readManifest(baseline) : null;
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
const cases=[];
const quantify=(values,p)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
async function launch(site,pack,id,isCandidate,label,views) {
  const context=await browser.newContext({viewport:{width:800,height:550},serviceWorkers:'block'});
  try {
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(site.origin+'/')?r.continue():r.abort());
    const offset=site.transfers.length;
    assert.equal((await page.goto(site.origin+'/world/next/?'+new URLSearchParams({start:id,backend}),{waitUntil:'domcontentloaded'})).status(),200);
    await page.locator('[data-backend='+backend+']').waitFor({timeout:60000});
    const firstFrame=await page.evaluate(()=>({ms:performance.now(),epoch:performance.timeOrigin}));
    const firstFrameMs=firstFrame.ms;
    const firstFrameBodyBytes=site.transfers.slice(offset).filter(r=>
      r.status===200 && r.finishedAt<=firstFrame.epoch+firstFrame.ms).reduce((sum,r)=>sum+r.bytes,0);
    const expected=pack.data.preview_starts[id].position;
    const state=page.locator(root);
    const eye=async()=> (await state.getAttribute('data-eye')).split(',').map(Number);
    const initial=await eye();
    assert.ok(Math.hypot(initial[0]-expected[0],initial[2]-expected[2])<.001);
    await state.locator('canvas').focus();
    await page.keyboard.down('w');
    try {
      await page.waitForFunction(([x,,z])=>{
        const pos=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return Math.hypot(pos[0]-x,pos[2]-z)>.35;
      },initial,{timeout:30000});
    } finally { await page.keyboard.up('w'); }
    const walked=await eye();
    const end=await page.evaluate(()=>({ms:performance.now(),epoch:performance.timeOrigin}));
    const beforeWalk=site.transfers.slice(offset).filter(r=>r.status===200 && r.finishedAt<=end.epoch+end.ms);
    const frameMs=await page.evaluate(()=>new Promise(resolve=>{
      const times=[]; const tick=now=>{
        times.push(now);
        if(times.length<32) requestAnimationFrame(tick);
        else resolve(times.slice(1).map((t,i)=>t-times[i]));
      };
      requestAnimationFrame(tick);
    }));
    const coarse=pack.data.chunks.filter(ref=>ref.kind==='terrain'||ref.kind==='skeleton');
    const prefix='/world/next/assets/';
    const earlyCoarse=coarse.filter(ref=>beforeWalk.some(row=>row.path===prefix+ref.file));
    const nearMaximum=Math.max(0,...earlyCoarse.map(({bounds:[w,n,e,s]})=>
      Math.hypot(Math.max(w-initial[0],0,initial[0]-e),Math.max(n-initial[2],0,initial[2]-s))));
    const atlas=pack.data.chunks.find(ref=>ref.kind==='overview');
    assert.ok(!atlas || !site.transfers.slice(offset).some(r=>r.path===prefix+atlas.file),
      'atlas was requested during walking before the overview was opened');
    const row={label,id,earlyCoarse:earlyCoarse.length,nearMaximum,firstFrameBodyBytes,firstFrameMs:Math.round(firstFrameMs),firstWalkMs:Math.round(end.ms),
      firstWalkBodyBytes:beforeWalk.reduce((sum,r)=>sum+r.bytes,0), firstWalkRequests:beforeWalk.length,
      walkedM:Math.hypot(walked[0]-initial[0],walked[2]-initial[2]), frameP95Ms:quantify(frameMs,.95)};
    if (isCandidate && views) {
      const picker=page.locator('[data-world-starts]');
      await picker.locator('summary').click();
      for (const id of required) {
        const link=picker.locator('[data-start-id='+id+']');
        assert.ok(await link.isVisible());
        assert.equal(new URL(await link.getAttribute('href')).searchParams.get('start'),id);
      }
      await picker.locator('summary').click();
      const beforeSwitch=await eye();
      const deadline=Date.now()+90000;
      if (atlas) for (;;) {
        const completed=new Set(site.transfers.slice(offset).filter(r=>r.status===200&&r.finishedAt).map(r=>r.path));
        if(pack.data.models.every(m=>completed.has(prefix+m.file))) break;
        assert.ok(Date.now()<deadline,'not all authored models were fetched on entry');
        await page.waitForTimeout(100);
      }
      await page.locator('[data-mode=overview]').click();
      await page.waitForFunction(()=>document.querySelector('[data-world-next]').dataset.overviewLayers==='geometry');
      const seen=JSON.parse(await state.getAttribute('data-overview-bounds'));
      const [w,n,e,s]=pack.data.terrain.bounds;
      assert.ok(seen[0]<w && seen[1]<n && seen[2]>e && seen[3]>s);
      if(coarse.length) {
        const deadline=Date.now()+120000;
        const completed=()=>new Set(site.transfers.slice(offset)
          .filter(r=>r.status===200 && r.finishedAt).map(r=>r.path));
        for (;;) {
          const seen=completed();
          if(coarse.every(ref=>seen.has(prefix+ref.file))) break;
          assert.ok(Date.now()<deadline,'overview did not request every coarse block');
          await page.waitForTimeout(100);
        }
        // A completed shader frame after both download/attach slots have drained.
        await page.waitForFunction(()=>{
          const {pending,terminal}=JSON.parse(document.querySelector('[data-world-next]').dataset.blocks);
          return !pending && !terminal;
        },{},{timeout:30000});
      }
      assert.ok(!atlas || !site.transfers.slice(offset).some(r=>r.path===prefix+atlas.file));
      row.overviewGeometry=coarse.length;
      const treeFiles=pack.data.chunks.filter(ref=>ref.kind==='trees').map(ref=>ref.file);
      if (treeFiles.length) {
        await page.waitForFunction(files=>{
          const drawn=new Set(JSON.parse(document.querySelector('[data-world-next]').dataset.treeTiles??'[]'));
          return files.every(file=>drawn.has(file));
        },treeFiles,{timeout:120000});
      }
      row.overviewTrees=treeFiles.length;
      await state.locator('canvas').screenshot({path:join(out,label+'-overview.png')});
      await page.locator('[data-mode=walk]').click();
      const returned=await eye();
      row.returnDeltaM=Math.hypot(...returned.map((v,i)=>v-beforeSwitch[i]));
      assert.ok(row.returnDeltaM<.025,'walking should resume at the same position');
      row.overviewBounds=seen;
      await state.locator('canvas').screenshot({path:join(out,label+'-walk.png')});
    }
    assert.deepEqual(errors,[]);
    cases.push(row);
    console.log(JSON.stringify(row));
  } finally {
    await context.close();
  }
}
try {
  for(let i=0;i<repeats;i++) {
    const pair=base ? [[base,basePack,false,'baseline'],[candidate,candidatePack,true,'candidate']] :
      [[candidate,candidatePack,true,'candidate']];
    for(const [site,pack,isCandidate,label] of i%2 ? [...pair].reverse() : pair) {
      await launch(site,pack,required[0],isCandidate,label+'-'+(i+1),isCandidate&&i===0);
    }
  }
  for(const id of required.slice(1)) await launch(candidate,candidatePack,id,true,id,false);
  const receipt={backend,local:'SwiftShader; identity-body bytes; browser frame cadence, not hardware FPS',
    candidate:{manifestSha256:candidatePack.sha256, bounds:candidatePack.data.terrain.bounds,
      staticBytes:candidate.files.filter(f=>f.path.startsWith('/world/next/')).reduce((sum,r)=>sum+r.bytes,0)},
    baseline:basePack?.sha256??null,cases};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
} finally {
  await browser.close();
  await candidate.close();
  await base?.close();
}
