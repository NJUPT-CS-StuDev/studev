import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ShapeUtils, Vector2 } from 'three';
import { serveWorld } from './world-origin.mjs';

const { WORLD_STEP_EVIDENCE: out, WORLD_STEP_DIST: dist, WORLD_STEP_ASSETS: assets, CHROME_BIN } = process.env;
assert.ok(out && dist && assets && CHROME_BIN);
const sha = value => createHash('sha256').update(value).digest('hex');
const source = await readFile(join(out,'shell.json'));
const shell = JSON.parse(source);
assert.equal(shell.schema,'teach2-diagnostic-hull/v1');
const station = JSON.parse(await readFile(join(out,'station.json')));
const officialGround = await readFile(join(assets,'ground.json'));
assert.equal(sha(officialGround),'35495248e52d98d5b70bba893e26e0223baaf9af7d849a21b1bb6f27dd6ede68');
const manifest = await readFile(join(assets,'manifest.json'));
assert.equal(sha(manifest),'1a167ef7a11480800ec423fbf085594acea3e058ee1a61e6187656b57a306634');

function toGlb(removed) {
  const rings=shell.coordinates.map(r=>r.slice(0,-1).map(([e,n])=>new Vector2(e+(removed?10000:0),-n)));
  const points=rings.flat(), n=points.length;
  const p=Float32Array.from([shell.top_m,shell.bottom_m].flatMap(y=>points.flatMap(q=>[q.x,y,q.y])));
  const faces=ShapeUtils.triangulateShape(rings[0],rings.slice(1)).flatMap(([a,b,c])=>[c,b,a,a+n,b+n,c+n]);
  let start=0;
  for(const ring of rings){
    for(let i=0;i<ring.length;i++){
      const a=start+i,b=start+(i+1)%ring.length;
      faces.push(a,b,b+n,a,b+n,a+n);
    }
    start+=ring.length;
  }
  assert.equal(faces.length/3,452);
  const b=Buffer.concat([Buffer.from(p.buffer),Buffer.from(Uint32Array.from(faces).buffer)]);
  const cols=[0,1,2].map(a=>[...p].filter((_,i)=>i%3===a));
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'diagnostic-shell'}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],buffers:[{byteLength:b.length}],
    bufferViews:[{buffer:0,byteLength:p.byteLength},{buffer:0,byteOffset:p.byteLength,byteLength:faces.length*4}],
    accessors:[{bufferView:0,componentType:5126,type:'VEC3',count:p.length/3,min:cols.map(c=>Math.min(...c)),max:cols.map(c=>Math.max(...c))},
      {bufferView:1,componentType:5125,type:'SCALAR',count:faces.length}]};
  const json=JSON.stringify(doc);
  const j=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4,' '));
  const head=Buffer.alloc(12);head.write('glTF');head.writeUInt32LE(2,4);head.writeUInt32LE(28+j.length+b.length,8);
  const chunk=(length,type)=>{const h=Buffer.alloc(8);h.writeUInt32LE(length);h.writeUInt32LE(type,4);return h;};
  return Buffer.concat([head,chunk(j.length,0x4e4f534a),j,chunk(b.length,0x004e4942),b]);
}
const site=await serveWorld(dist,'edgeone.json');
const browser=await chromium.launch({executablePath:CHROME_BIN,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const prefix='/world/next/assets/';
const rows=[];
const replay=process.env.WORLD_STEP_REPLAY ?
  JSON.parse(await readFile(process.env.WORLD_STEP_REPLAY,'utf8')) : undefined;
const wall={position:[1.75,-14.9,680],target:[1.75,-14.9,675],vfov:56};
const stats=xs=>{
  const sorted=[...xs].sort((a,b)=>a-b);
  return {p50: sorted[Math.ceil(.5*sorted.length)-1],p95:sorted[Math.ceil(.95*sorted.length)-1],max:sorted.at(-1)};
};
async function run(label,{fixed=false,guard=false,removed=false,deltas,stress=false,physicsOnly=true}={}){
  const pose=guard?wall:station;
  const j=JSON.parse(manifest);
  const hull=toGlb(removed);
  j.contact_audit_hull={file:'teach2-step-audit.glb',sha256:sha(hull)};
  j.preview_starts={...j.preview_starts,case:pose};
  const page=await browser.newPage({viewport:stress?{width:960,height:600}:{width:640,height:400},serviceWorkers:'block'});
  if(deltas) await page.addInitScript(v=>window.worldAuditDeltas=v,deltas);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==site.origin)return r.abort();
    if(url.pathname===prefix+'manifest.json')return r.fulfill({json:j});
    if(url.pathname===prefix+j.contact_audit_hull.file)return r.fulfill({body:hull,contentType:'model/gltf-binary'});
    if(url.pathname.startsWith(prefix)){
      const file=url.pathname.slice(prefix.length);
      if(!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|glb|js|wasm)$/.test(file)) return r.abort();
      return r.fulfill({path:join(assets,file)});
    }
    return r.continue();
  });
  try{
    await page.goto(site.origin+'/world/next/?start=case&backend=webgl2&physics='+(fixed?'fixed':'variable')+(physicsOnly?'&physicsOnly=1':''),{waitUntil:'domcontentloaded'});
    const root=page.locator('[data-world-next][data-backend=webgl2]');
    await root.waitFor({timeout:90000});
    await page.waitForFunction(()=>Number(JSON.parse(document.querySelector('[data-world-next]').dataset.blocks??'{}').ready??0)>=0);
    // The wall guard begins inside the 12 m eager neighborhood; the approach must
    // wait for the same teach2 visual asset and collision replacement in every mode.
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/teach2-south.glb')),{},{timeout:90000});
    await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks??'{}').pending===0,{},{timeout:90000});
    const start=(await root.getAttribute('data-eye')).split(',').map(Number);
    assert.ok(Math.hypot(start[0]-pose.position[0],start[2]-pose.position[2])<.001);
    const n=Math.hypot(pose.target[0]-pose.position[0],pose.target[2]-pose.position[2]);
    const heading=[(pose.target[0]-pose.position[0])/n,(pose.target[2]-pose.position[2])/n];
    await root.locator('canvas').focus();
    if (!deltas && physicsOnly) await page.evaluate(() => {
      // Real RAF timestamps under a reproducible bursty main-thread load.
      let n=0;
      const timer=setInterval(()=>{
        const ms=[0,12,31,0,68,5,91,19][n++%8];
        const end=performance.now()+ms;
        while(performance.now()<end){}
        if(n===400) clearInterval(timer);
      },43);
    });
    await page.keyboard.down('w');
    try{
      await page.waitForFunction(({traceLength})=>{
        const a=window.worldAuditFrames??[];
        return traceLength ? a.length>=traceLength : a.reduce((sum,r)=>sum+r[1],0)>=8;
      },{traceLength:deltas?.length},{timeout:105000});
    } finally {await page.keyboard.up('w');}
    const frames=(await page.evaluate(()=>window.worldAuditFrames)).slice(0,deltas?.length);
    const end=(await root.getAttribute('data-eye')).split(',').map(Number);
    const alongM=(end[0]-start[0])*heading[0]+(end[2]-start[2])*heading[1];
    const steps=JSON.parse(await root.getAttribute('data-contact-audit')??'[]');
    const hitShell=steps.some(s=>s.contacts.some(c=>c.shape==='teach2-south.glb:diagnostic-shell'));
    assert.deepEqual(errors,[]);
    if(label.endsWith('-fixed') && !removed && !physicsOnly)
      await root.locator('canvas').screenshot({path:join(out,label+'.png'),timeout:30000});
    const row={label, start, end, alongM, passed:guard?end[2]>677.777:alongM>=station.minimum_m, hitShell,
      hull:sha(hull), rawMs:stats(frames.map(r=>r[0]*1000)), costMs:stats(frames.map(r=>r[3])),
      simulatedS:frames.reduce((sum,r)=>sum+r[1],0),clampedFrames:frames.filter(r=>r[1]===.05).length,
      stepsByFrame:frames.reduce((a,r)=>(a[r[2]]=(a[r[2]]??0)+1,a),{}),frames};
    rows.push(row);
    await writeFile(join(out,'receipt.json'),JSON.stringify({manifest:sha(manifest),ground:sha(officialGround),shell:sha(source),rows},null,2)+'\n');
    console.log(JSON.stringify({...row,frames:row.frames.length}));
    return row;
  }finally{await page.close();}
}
try {
  for(const stress of [false,true]){
    const label=stress?'mixed-browser':'capped-browser';
    const capture=replay?.rows.find(row=>row.label===(stress?'mixed-browser-live':'640x400-live')) ??
      await run(label+'-live',{stress,physicsOnly:stress});
    assert.ok(capture?.frames.length,'Missing native frame trace');
    const deltas=capture.frames.map(r=>r[1]);
    if(stress) assert.ok(deltas.some(s=>s<.024) && deltas.some(s=>s>.026 && s<.044) && deltas.some(s=>s>=.049),'Mixed browser cadence did not vary');
    await run(label+'-variable',{deltas,stress});
    await run(label+'-fixed',{deltas,fixed:true,stress});
    for(const fixed of [false,true]) await run(label+'-wall-'+(fixed?'fixed':'variable'),{deltas,fixed,guard:true,stress});
    await run(label+'-no-wall-fixed',{deltas,fixed:true,guard:true,removed:true,stress});
  }
}finally{await browser.close();await site.close();}
