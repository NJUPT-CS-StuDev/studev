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
assert.equal(sha(manifest),'7b53e0791d0c0e489fc6b71e1b5d07f5bab463894e5acc0f8331f33ade21e84c');
const original = await readFile(join(assets,'teach2-south.glb'));
const originalSha = sha(original);
assert.equal(originalSha,'66ad0f6a0aa3611b0a5ef323d8861b68e57e17b9eb64a5018c46107f8fbdef21');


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
const matchedStarts=new Map();
async function run(label,{physics,guard=false,removed=false,deltas,stress=false,physicsOnly=true}={}){
  const pose=guard?wall:station;
  const j=JSON.parse(manifest);
  // Never override the production GLB except in the missing-wall negative control.
  const hull=removed ? toGlb(true) : null;
  if(hull) j.contact_audit_hull={file:'teach2-step-audit.glb',sha256:sha(hull)};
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
    if(hull && url.pathname===prefix+j.contact_audit_hull.file)return r.fulfill({body:hull,contentType:'model/gltf-binary'});
    if(url.pathname.startsWith(prefix)){
      const file=url.pathname.slice(prefix.length);
      if(!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|glb|js|wasm)$/.test(file)) return r.abort();
      return r.fulfill({path:join(assets,file)});
    }
    return r.continue();
  });
  try{
    await page.goto(site.origin+'/world/next/?start=case&backend=webgl2&physics='+(physics??'variable')+'&commonWarmup=1'+(physicsOnly?'&physicsOnly=1':''),{waitUntil:'domcontentloaded'});
    const root=page.locator('[data-world-next][data-backend=webgl2]');
    await root.waitFor({timeout:90000});
    await page.waitForFunction(()=>Number(JSON.parse(document.querySelector('[data-world-next]').dataset.blocks??'{}').ready??0)>=0);
    // The wall guard begins inside the 12 m eager neighborhood; the approach must
    // wait for the same teach2 visual asset and collision replacement in every mode.
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/teach2-south.glb')),{},{timeout:90000});
    await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks??'{}').pending===0,{},{timeout:90000});
    const start=(await root.getAttribute('data-eye')).split(',').map(Number);
    const warm=JSON.parse(await root.getAttribute('data-audit-warm'));
    const key=guard?'wall':'approach';
    if(!removed && matchedStarts.has(key)) assert.deepEqual(warm,matchedStarts.get(key),'Warmup must be identical');
    if(!removed && !matchedStarts.has(key)) matchedStarts.set(key,warm);
    assert.ok(Math.hypot(start[0]-pose.position[0],start[2]-pose.position[2])<.001);
    const n=Math.hypot(pose.target[0]-pose.position[0],pose.target[2]-pose.position[2]);
    const heading=[(pose.target[0]-pose.position[0])/n,(pose.target[2]-pose.position[2])/n];
    await root.locator('canvas').focus();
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
    const hitShell=steps.some(s=>s.contacts.some(c=>c.shape.startsWith('teach2-south.glb:') && !c.shape.endsWith(':diagnostic-shell')));
    assert.deepEqual(errors,[]);
    if(!removed && !physicsOnly)
      await root.locator('canvas').screenshot({path:join(out,label+'.png'),timeout:30000});
    const row={label,physics,warm, start, end, alongM, passed:guard?end[2]>677.777:alongM>=station.minimum_m, hitShell,
      hull:hull?sha(hull):originalSha, rawMs:stats(frames.map(r=>r[0]*1000)), costMs:stats(frames.map(r=>r[3])),
      simulatedS:frames.reduce((sum,r)=>sum+r[1],0),stepsTotal:frames.reduce((sum,r)=>sum+r[2],0), firstSolverDt:frames[0]?.[4], residualSeconds:frames.at(-1)?.[5],
      clampedFrames:frames.filter(r=>r[1]===.05).length,
      stepsByFrame:frames.reduce((a,r)=>(a[r[2]]=(a[r[2]]??0)+1,a),{}),frames};
    rows.push(row);
    await writeFile(join(out,'receipt.json'),JSON.stringify({manifest:sha(manifest),ground:sha(officialGround),shell:sha(source),rows},null,2)+'\n');
    console.log(JSON.stringify({...row,frames:row.frames.length}));
    return row;
  }finally{await page.close();}
}
try {
  assert.ok(replay,'Supply captured raw timing receipt via WORLD_STEP_REPLAY');
  const mixed=replay.rows.find(row=>row.label==='mixed-browser-live');
  const capped=replay.rows.find(row=>row.label==='640x400-live');
  assert.ok(mixed && capped);
  const profiles={
    '22hz':Array.from({length:Math.ceil(7.5*22)},()=>1/22),
    '28hz':Array.from({length:Math.ceil(7.5*28)},()=>1/28),
    '31hz':Array.from({length:Math.ceil(7.5*31)},()=>1/31),
    mixed:mixed.frames.map(r=>Math.min(.05,r[0])),
    capped:capped.frames.map(r=>Math.min(.05,r[0])),
  };
  const requested=process.env.WORLD_STEP_PROFILES?.split(',')??Object.keys(profiles);
  for(const key of requested){
    const deltas=profiles[key];
    assert.ok(deltas?.length);
    for(const physics of ['variable','aligned','fix60','fix120']){
      await run(key+'-'+physics,{deltas,physics});
      await run(key+'-wall-'+physics,{deltas,physics,guard:true});
    }
  }
  const tail=requested.at(-1);
  await run(tail+'-no-wall-fix60',{deltas:profiles[tail],physics:'fix60',guard:true,removed:true});
}finally{await browser.close();await site.close();}
