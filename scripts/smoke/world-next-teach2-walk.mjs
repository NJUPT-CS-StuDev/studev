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
const input = await readJson(receiptFile);
const junction = input.schema==='world-three-0528-walk/v1';
const lecture = input.schema==='world-three-lecture-court-qa/v1';
const extended=lecture||junction;
const locked = extended ? {source_commit:input.source_commit, collision_sha256:input.input_sha256.collision,
  stage_files:Object.fromEntries(Object.entries(input.stage_files).map(([name,sha256])=>[name,{sha256}]))} : input.asset_lock;
assert.equal(input.axis,'east/up/south');
if (junction) {
  assert.equal(locked.source_commit,'377dc1fb56a052c3bd5f1a74266dfb90d3771711');
  assert.equal(input.input_sha256.context,locked.stage_files['context.json'].sha256);
  assert.deepEqual(input.segments.map(([id,kind])=>[id,kind]),
    ['1264','0528','0528','1264'].map(id=>['仙林/way/'+id,'pedestrian']));
  assert.deepEqual(input.excluded_spurs,['仙林/way/3968','仙林/way/4061']);
} else if (lecture) {
  assert.equal(input.excluded_spur,'仙林/way/4061');
  assert.equal(input.excluded_entrance,'仙林/特大教室/entrance/02');
  assert.deepEqual(input.segments.map(([,kind])=>kind),[...Array(3).fill('service'),...Array(7).fill('pedestrian')]);
  assert.equal(locked.source_commit,'377dc1fb56a052c3bd5f1a74266dfb90d3771711');
} else {
  assert.equal(input.schema,'world-three-teach2-exterior-qa/v1');
  assert.deepEqual(input.route_ids,['仙林/way/1246','仙林/way/3986']);
  assert.equal(locked.source_commit,'2a1da50e2edb43cd1457cdd961f7e654a138fbe5');
}
const stage = join(author,'stage');
assert.equal(sha(await readFile(join(author,'collision.json'))),locked.collision_sha256);
assert.equal(Object.keys(locked.stage_files).length,11);
for(const [name, expect] of Object.entries(locked.stage_files)){
  assert.match(name,/^(?:basis\/)?[\w.-]+$/);
  const actual=await readFile(join(stage,name));
  if(expect.bytes!=null) assert.equal(actual.length,expect.bytes,name);
  assert.equal(sha(actual),expect.sha256,name);
}
const manifest = await readJson(join(stage,'manifest.json'));
assert.equal(manifest.source_commit,locked.source_commit);
const context = await readJson(join(stage,'context.json'));
assert.equal(context.schema,'world-three-context/v1');
assert.deepEqual(context.groups.map(g=>g.id).sort(),['asphalt','grass','paving-grey','paving-warm-stone','paving-weathered-warm-grey','water', ...(extended?['proxy-floor-band','roof-membrane','tile-warm-grey','tile-white']:[])].sort());
if(extended){
  // The build declares each material's initial ground prefix. Render the
  // complete source triangles, but never turn a proxy roof/wall into ground.
  assert.equal(context.ground_receives_only,true);
  context.groups=context.groups.flatMap(g=>{
    const split=g.ground_triangles*3;
    assert.ok(Number.isInteger(split)&&split>=0&&split<=g.indices.length);
    return [{...g,indices:g.indices.slice(0,split),support:g.id!=='water'},
      {...g,indices:g.indices.slice(split),support:false}].filter(part=>part.indices.length);
  });
} else {
  for(const group of context.groups) group.support=group.id!=='water';
}
const xyz = context.positions_enu, points = input.waypoints_eus;
assert.equal(points.length,junction?5:lecture?11:3);
if(junction){
  assert.deepEqual(points[0],points[4]);
  assert.deepEqual(points[1],points[3]);
  assert.deepEqual(points[1],[43.398019,-15.5,585.410824]);
  assert.deepEqual(points[2],[43.184588,-15.5,575.0559]);
}
const routeIndices=junction?[0,1,2,3,4]:lecture?[0,3,5,6,8,10]:[0,1,2];
const heading=(a,b)=>Math.atan2(b[0]-a[0],a[2]-b[2]);
const norm=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const project=(p,a,b)=>{
  const x=b[0]-a[0], z=b[2]-a[2], d=x*x+z*z;
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[2]-a[2])*z)/d));
  return {t, gap:Math.hypot(p[0]-a[0]-t*x,p[2]-a[2]-t*z)};
};
for(let i=1;i<routeIndices.length;i++){
  const a=routeIndices[i-1],b=routeIndices[i];
  // Keep the locked semantic turns. Only combine nearly co-linear edges,
  // including the 9 mm map edge which a normal frame can cross in one step.
  for(let j=a+1;j<b;j++) assert.ok(project(points[j],points[a],points[b]).gap<.01);
}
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
  cameras:{ W1:{ position:points[0],target:points[routeIndices[1]],vfov:65 } },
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
  camera:'real preview controller, start at the fixture ground point; W input and pointer turns',
  routeIndices,
  routeSha256:sha(await readFile(receiptFile)), sourceCommit:locked.source_commit,
  stagedManifestSha256:sha(await readFile(join(dest,'manifest.json'))),
  sourceAssetLock:locked, fixtureModels:modelFiles.map(m=>m.file), terrain,
  limitations:'Author context proxy triangles are visible, but proxy obstacles are not installed beyond the four GLB colliders. Author-specific vegetation and decorative shaders are not installed. Gate collision JSON is verified but not fed to the shipped product. Exterior diagnostic only.',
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
      },{a,dx,dz,len},{polling:10,timeout:210000});
    } finally { await page.keyboard.up('w'); inputs.push({key:'W',phase:'up',label}); }
    return eye();
  };
  const start=await eye();
  assert.ok(norm(start,points[0])<.05);
  await take('01-start');
  const stages=[];
  let yaw=heading(points[0],points[routeIndices[1]]);
  for(let leg=1;leg<routeIndices.length;leg++){
    const a=points[routeIndices[leg-1]],b=points[routeIndices[leg]];
    const label=junction?['1264 eastbound','0528 northbound','0528 southbound','1264 westbound'][leg-1]:lecture?['1247–1249 service','0533–0532 pedestrian','0531 pedestrian','0530–0529 pedestrian','1264–1263 pedestrian'][leg-1]:['1246','3986'][leg-1];
    if(leg>1) {
      const delta=heading(await eye(),b)-yaw;
      const pixels=Math.round(Math.atan2(Math.sin(delta),Math.cos(delta))/.005);
      await page.mouse.move(340,240);
      for(let remaining=pixels;remaining!==0;){
        const chunk=Math.sign(remaining)*Math.min(Math.abs(remaining),315);
        await page.mouse.move(340,240);
        await page.mouse.down();
        try { await page.mouse.move(340+chunk,240,{steps:10}); }
        finally { await page.mouse.up(); }
        remaining-=chunk;
      }
      yaw+=pixels*.005;
      inputs.push({kind:'pointerTurn',pixels});
      if(junction || !lecture || leg===2 || leg===5) await take('0'+leg+'-turn');
    }
    const actual=await drive(a,b,label);
    assert.ok(norm(actual,b)<.26,'Outside diagnostic endpoint: '+JSON.stringify({label,actual,b}));
    stages.push({label,actual,endpointErrorM:norm(actual,b)});
  }
  const end=stages.at(-1).actual;
  await take(junction?'05-return':lecture?'06-fork':'03-stop');
  const trace=await page.evaluate(()=>window.__teach2Trace);
  const frames=trace.filter(r=>r.after), motion=frames.filter(r=>Math.hypot(...r.request)>0);
  const routeErrorM=motion.map(r=>Math.min(...points.slice(1).map((b,i)=>project(r.after,points[i],b).gap)));
  const score={ setup, start, stages, end, inputs, trace, errors,
    plannedServiceM:extended?input.segments.filter(row=>row[1]==='service').reduce((sum,row)=>sum+row[2],0):null,
    plannedPedestrianM:extended?input.segments.filter(row=>row[1]==='pedestrian').reduce((sum,row)=>sum+row[2],0):null,
    maxRouteDeviationM:Math.max(...routeErrorM),
    traveledM:motion.reduce((sum,r)=>sum+norm(r.position,r.after),0),
    endpointErrorM:norm(end,points.at(-1)), resetFrames:frames.filter(r=>r.reset).length,
    nonGroundedMotionFrames:motion.filter(r=>!r.grounded).length,
    hitNormals:{ ground:motion.flatMap(r=>r.hits).filter(h=>Math.abs(h.normal[1])>=.7).length,
      side:motion.flatMap(r=>r.hits).filter(h=>Math.abs(h.normal[1])<.7).length },
    peakPerStepDropM:Math.max(0,...motion.map(r=>r.position[1]-r.after[1])) };
  await dump(join(output,'walk.json'),score);
  assert.deepEqual(errors, []);
  assert.equal(score.resetFrames,0);
  if(junction){
    assert.equal(score.nonGroundedMotionFrames,0);
    assert.equal(score.hitNormals.side,0);
    assert.ok(stages[1].endpointErrorM<.24 && stages[2].endpointErrorM<.24);
    assert.ok(score.traveledM>score.plannedPedestrianM-.8);
  }
  assert.ok(score.endpointErrorM<.24 && score.peakPerStepDropM<.3 && score.maxRouteDeviationM<.35);
  assert.ok(trace.filter(r=>r.event==='W down'&&r.trusted).length===routeIndices.length-1);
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
