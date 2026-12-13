// An isolated QA fixture. Do not deploy the copied dist or its instrumented module.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const [dist, author, receiptFile, output] = process.argv.slice(2).map(f=>resolve(f));
assert.ok(output, 'usage: <92f932a dist> <author build dir> <route receipt> <new evidence dir>');
assert.ok(!output.startsWith(dist+'/') && !output.startsWith(author+'/'));
await mkdir(output);
const sha = b=>createHash('sha256').update(b).digest('hex');
const readJson = async file=>JSON.parse(await readFile(file));
const dump = (file,obj)=>writeFile(file, JSON.stringify(obj,null,2)+'\n');
const input = await readJson(receiptFile), locked = input.asset_lock;
assert.equal(input.schema,'world-three-teach2-exterior-qa/v1');
assert.equal(input.axis,'east/up/south');
assert.deepEqual(input.route_ids,['仙林/way/1246','仙林/way/3986']);
assert.equal(locked.source_commit,'2a1da50e2edb43cd1457cdd961f7e654a138fbe5');
const stage = join(author,'stage');
assert.equal(sha(await readFile(join(author,'collision.json'))),locked.collision_sha256);
assert.equal(Object.keys(locked.stage_files).length,11);
for(const [name, expect] of Object.entries(locked.stage_files)){
  assert.match(name,/^(?:basis\/)?[\w.-]+$/);
  const actual=await readFile(join(stage,name));
  assert.equal(actual.length,expect.bytes,name); assert.equal(sha(actual),expect.sha256,name);
}
const manifest = await readJson(join(stage,'manifest.json'));
assert.equal(manifest.source_commit,locked.source_commit);
const context = await readJson(join(stage,'context.json'));
assert.equal(context.schema,'world-three-context/v1');
assert.deepEqual(context.groups.map(g=>g.id).sort(),['asphalt','grass','paving-grey','paving-warm-stone','paving-weathered-warm-grey','water'].sort());
// The source audit treats exactly the non-water triangle groups as support.
// Carry that semantic into the production preview's context schema, unmodified vertices/indices.
for(const group of context.groups) group.support=group.id!=='water';
const xyz = context.positions_enu, points = input.waypoints_eus;
assert.equal(points.length,3);
for(const p of points) assert.ok(p.length===3 && p.every(Number.isFinite));
const x=[], y=[], z=[];
for(let i=0;i<xyz.length;i+=3) { x.push(xyz[i]); z.push(-xyz[i+1]); y.push(xyz[i+2]); }
const terrain={bounds:[Math.min(...x),Math.min(...z),Math.max(...x),Math.max(...z)],minimumUp:Math.min(...y)};
const fixture = join(output,'fixture');
await cp(dist,fixture,{recursive:true});
const dest = join(fixture,'world/next/assets');
await rm(dest,{recursive:true});
await mkdir(join(dest,'basis'),{recursive:true});
for(const name of Object.keys(locked.stage_files).filter(n=>n.endsWith('.glb')||n.startsWith('basis/'))) await cp(join(stage,name),join(dest,name));
const contextBytes=JSON.stringify(context)+'\n';
await writeFile(join(dest,'context.json'),contextBytes);
const modelFiles = manifest.models.map(ref=>{
  assert.equal(ref.sha256,locked.stage_files[ref.file].sha256);
  return {...ref,cameras:['W1']};
});
await dump(join(dest,'manifest.json'),{
  cameras:{ W1:{ position:points[0],target:points[1],vfov:65 } },
  context:{file:'context.json',sha256:sha(contextBytes)}, terrain, chunks:[], models:modelFiles,
});
const folder=join(fixture,'_astro');
const modules=(await readdir(folder)).filter(name=>/^next\.astro.*\.js$/.test(name));
assert.equal(modules.length,1);
const moduleFile=join(folder,modules[0]), module=await readFile(moduleFile,'utf8');
const productHash='8224fcd48af7c5f7dfc22940b181245921ee1893e44f0a1393dac416cebd9d9e';
assert.equal(sha(module),productHash,'The shipped controller is not the locked 92f932a module');
const before='let n=A.computedMovement(),i=k.translation(),[a,o,s,c]=f.bounds;';
assert.ok(module.includes(before) && module.indexOf(before)===module.lastIndexOf(before));
const after='_.timestep=r,_.step(),k.translation().y<O.y-16&&';
assert.ok(module.includes(after) && module.indexOf(after)===module.lastIndexOf(after));
const observed=module
  .replace(before,before+'window.__teach2Observe?.(A,i,n,[e*2.6*r,t*2.6*r]);')
  .replace(after,'_.timestep=r,_.step(),window.__teach2Finish?.(k.translation(),k.translation().y<O.y-16),k.translation().y<O.y-16&&');
// Read only; inserts no collision, keyboard, ground, control or camera changes.
await writeFile(moduleFile,observed);
const setup={
  appCommit:'92f932ae38c4125d73072d24f8083eff309fed30',
  publishedModuleSha256:productHash, instrumentedModuleSha256:sha(observed),
  camera:'real preview controller, start at the fixture terrestrial point; W key and one pointer turn',
  routeSha256:sha(await readFile(receiptFile)), sourceCommit:locked.source_commit,
  stagedManifestSha256:sha(await readFile(join(dest,'manifest.json'))),
  sourceAssetLock:locked, fixtureModels:modelFiles.map(m=>m.file), terrain,
  limitations:'No runtime support for author viewer trees, proxies or decorative shader; four authored GLBs use the shipped mesh-collider policy. Authored gate collision JSON is verified but not fed to the shipped product; exact shipped control only, not a full appearance or all-campus physics check.',
};
await dump(join(output,'setup.json'),setup);
const host=await serveWorld(fixture,join(fixture,'edgeone.json'));
const inputs=[], errors=[];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
let page;
try {
  page=await browser.newPage({viewport:{width:680,height:400},serviceWorkers:'block'});
  await page.route('**/*', r=>r.request().url().startsWith(host.origin+'/')?r.continue():r.abort());
  page.on('pageerror', err=>errors.push(err.message));
  page.on('response', r=>{if(r.url().startsWith(host.origin+'/')&&r.status()>=400) errors.push(r.url()+': '+r.status());});
  await page.addInitScript(()=>{
    const trace=window.__teach2Trace=[];
    const xyz=o=>[o.x,o.y,o.z];
    document.addEventListener('keydown',e=>{ if(e.code==='KeyW') trace.push({event:'W down',at:performance.now(),trusted:e.isTrusted}); },true);
    document.addEventListener('keyup',e=>{ if(e.code==='KeyW') trace.push({event:'W up',at:performance.now(),trusted:e.isTrusted}); },true);
    document.addEventListener('pointermove',e=>{if(e.buttons) trace.push({event:'pointer turn',at:performance.now(),trusted:e.isTrusted,x:e.clientX});},true);
    window.__teach2Observe=(controller,position,move,request)=>{
      const hits=[];
      for(let j=0;j<controller.numComputedCollisions();j++){
        const hit=controller.computedCollision(j);
        if(hit) hits.push({normal:xyz(hit.normal1),remaining:xyz(hit.translationDeltaRemaining),toi:hit.toi});
      }
      trace.push({at:performance.now(),position:xyz(position),move:xyz(move),request,
        grounded:controller.computedGrounded(),hits});
    };
    window.__teach2Finish=(position,reset)=>{
      const row=trace.at(-1);
      if(row?.position){ row.after=xyz(position); row.reset=reset; }
    };
  });
  assert.equal((await page.goto(host.origin+'/world/next/?backend=webgl2')).status(),200);
  await page.locator('[data-backend=webgl2]').waitFor({timeout:45000});
  const root=page.locator('[data-world-next]'), canvas=root.locator('canvas');
  const eye=async ()=>(await root.getAttribute('data-eye')).split(',').map(Number);
  const norm=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
  const take=async label=>page.screenshot({path:join(output,label+'.png')});
  const drive=async (a,b,label)=>{
    const dx=b[0]-a[0],dz=b[2]-a[2],len=Math.hypot(dx,dz);
    await canvas.focus();
    inputs.push({key:'W',phase:'down',label});
    await page.keyboard.down('w');
    try {
      await page.waitForFunction(({a,dx,dz,len})=>{
        const eye=document.querySelector('[data-world-next]')?.dataset.eye?.split(',').map(Number);
        return eye && ((eye[0]-a[0])*dx+(eye[2]-a[2])*dz)/len>=len-.09;
      },{a,dx,dz,len},{polling:10,timeout:90000});
    } finally { await page.keyboard.up('w'); inputs.push({key:'W',phase:'up',label}); }
    return eye();
  };
  const start=await eye();
  assert.ok(norm(start,points[0])<.05);
  await take('01-start');
  const atTurn=await drive(points[0],points[1],'1246');
  assert.ok(norm(atTurn,points[1])<.24, 'Off the mapped junction');
  const az=(a,b)=>Math.atan2(b[0]-a[0],a[2]-b[2]);
  const delta=az(atTurn,points[2])-az(points[0],points[1]);
  const pixels=Math.round(Math.atan2(Math.sin(delta),Math.cos(delta))/.005);
  assert.ok(Math.abs(pixels)<330);
  await page.mouse.move(340,240);
  await page.mouse.down();
  try { await page.mouse.move(340+pixels,240,{steps:10}); }
  finally { await page.mouse.up(); }
  inputs.push({kind:'pointerTurn',pixels});
  await take('02-turn');
  const end=await drive(points[1],points[2],'3986');
  await take('03-stop');
  const trace=await page.evaluate(()=>window.__teach2Trace);
  const frames=trace.filter(r=>r.after), motion=frames.filter(r=>Math.hypot(...r.request)>0);
  const score={ setup, start, atTurn, end, inputs, trace, errors,
    traveledM:motion.reduce((sum,r)=>sum+norm(r.position,r.after),0),
    endpointErrorM:norm(end,points[2]), resetFrames:frames.filter(r=>r.reset).length,
    nonGroundedMotionFrames:motion.filter(r=>!r.grounded).length,
    hitNormals:{ ground:motion.flatMap(r=>r.hits).filter(h=>Math.abs(h.normal[1])>=.7).length,
      side:motion.flatMap(r=>r.hits).filter(h=>Math.abs(h.normal[1])<.7).length },
    peakPerStepDropM:Math.max(0,...motion.map(r=>r.position[1]-r.after[1])) };
  await dump(join(output,'walk.json'),score);
  assert.deepEqual(errors, []);
  assert.equal(score.resetFrames,0);
  assert.ok(score.endpointErrorM<.24 && score.peakPerStepDropM<.3);
  assert.ok(trace.filter(r=>r.event==='W down'&&r.trusted).length>=2);
  assert.ok(trace.some(r=>r.event==='pointer turn'&&r.trusted));
  console.log(JSON.stringify({...score,setup:undefined,trace:undefined}));
} catch(error) {
  if(page) {
    await dump(join(output,'failure.json'),{
      error:String(error), errors, inputs,
      trace:await page.evaluate(()=>window.__teach2Trace).catch(()=>null),
    });
    await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});
  }
  throw error;
} finally { await browser.close(); await host.close(); }
