import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import RAPIER from '@dimforge/rapier3d-compat';

// An offline probe of the locked data, not a replacement for the browser controller.
const dir = process.argv[2] ?? 'web/public/world/next/assets';
const withBoundary = process.argv.includes('--boundary');
const { prism, waterBarriers, limitStep } = await import('../../../web/campus/game-next/authored-collision.ts');
const manifestBytes = await readFile(join(dir, 'manifest.json'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(sha(manifestBytes), '807468144ec19528cd84148bbbcdfb7eab8ee2e61a76b98f5247336cc3cca079');
const m = JSON.parse(manifestBytes), c = m.collision_authoring;
assert.equal(m.ground_source, '40b97ec6d68538f3152b9eef818d354e82c1c848');
const bytes = await readFile(join(dir, m.context.file));
assert.equal(sha(bytes), m.context.sha256);
const data = JSON.parse(bytes);
const vertices = data.positions_enu.map((v,i,a) => i%3===1 ? a[i+1] : i%3===2 ? -a[i-1] : v);
const ground = data.groups.filter(g => g.support).flatMap(g => g.indices);
assert.ok(ground.length && data.groups.some(g => g.id === 'water' && !g.support));
await RAPIER.init();

function contains(ring,x,y) {
  let yes = false;
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const [a,b]=ring[i], [u,v]=ring[j];
    if ((b>y)!==(v>y) && x < (u-a)*(y-b)/(v-b)+a) yes=!yes;
  }
  return yes;
}
const insideInterior = (r,x,z) => contains([...r,r[0]],x,z);
const inPlan = (plan,x,z) => contains(plan.coordinates[0],x,-z) &&
  !plan.coordinates.slice(1).some(ring => contains(ring,x,-z));
const pool = Object.values(c.nonwalkable_water)[0];
const boundaries = withBoundary ? waterBarriers(c) : [];
const rimIndex = c.volumes.findIndex(v => v.plan.coordinates.length===2);
assert.ok(rimIndex>=0);
const positions = [[53.6103401184,820.9619750976562],[48.5,828.5],[54,726],[54,721],[54,714]];
assert.ok(inPlan(pool.plan,...positions[0]));
assert.ok(inPlan(c.opening_plan,...positions[2]));

function prisma(world,volume) {
  const {positions,indices}=prism(volume);
  return world.createCollider(RAPIER.ColliderDesc.trimesh(positions,indices));
}
function scene({falseWater=false,omitColumns=false}={}) {
  const world=new RAPIER.World({x:0,y:-9.81,z:0}), names=new Map();
  const groundShape=world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(vertices),new Uint32Array(ground)));
  names.set(groundShape.handle,'authored-ground');
  for(const [i,v] of c.volumes.entries()){
    if(omitColumns && v.entity_id.endsWith('南门方柱')) continue;
    names.set(prisma(world,v).handle,i===rimIndex ? 'authored-pool-rim' : v.entity_id);
  }
  if(falseWater) {
    const hit=prisma(world,{plan:pool.plan,role:'solid',bottom_m:pool.water_m-.01,top_m:pool.water_m});
    names.set(hit.handle,'mutation-render-water');
  }
  world.step();
  const support=(x,z,y=1)=> {
    const r=new RAPIER.Ray({x,y,z},{x:0,y:-1,z:0});
    const h=world.castRay(r,40,true);
    return h?{entity:names.get(h.collider.handle),y:y-h.timeOfImpact}:null;
  };
  return {world,names,support};
}
const baseline=scene();
const probes=positions.map(([x,z])=>({x,z,hit:baseline.support(x,z,-9)}));
assert.equal(probes[0].hit,null,'pool interior gained support');
assert.equal(probes[1].hit.entity,'authored-ground');
assert.ok(Math.abs(probes[1].hit.y+16.5)<1e-4);
const mutation=scene({falseWater:true});
assert.equal(mutation.support(...positions[0],-9).entity,'mutation-render-water',
  'positive control must reproduce the false support');
const westEdge=c.volumes[rimIndex].plan.coordinates;
const mid=ring=>[(ring[0][0]+ring[1][0])/2,-(ring[0][1]+ring[1][1])/2];
const [ax,az]=mid(westEdge[0]);
// Sample the narrow rim with a downward ray, not a whole-foot capsule at its edge.
let rimHit;
for(let dx=-.24;dx<=.25;dx+=.01) {
  const r=baseline.support(ax+dx,az,-9);
  if(r?.entity==='authored-pool-rim'){rimHit=r;break;}
}
assert.ok(rimHit,'pool rim must remain solid');
assert.ok(Math.abs(rimHit.y+16.42)<1e-4);

const rate = 60, dt=1/rate, speed=2.6, center=.82;
const position = v => [v.x,v.y,v.z].map(n=>+n.toFixed(5));
function walk(s,start,targets) {
  const {world,names,support}=s;
  const startSurface=support(...start,-9);
  assert.ok(startSurface,'walk requires ground at the initial point');
  const body=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased()
    .setTranslation(start[0],startSurface.y+center+.025,start[1]));
  const capsule=world.createCollider(RAPIER.ColliderDesc.capsule(.54,.28),body);
  const walker=world.createCharacterController(.02);
  walker.enableSnapToGround(.25); walker.enableAutostep(.18,.24,false);
  let fall=0;
  const legs=[];
  for(const [x,z] of targets){
    const before=position(body.translation());
    const steps=Math.ceil(Math.hypot(x-before[0],z-before[2])*rate/speed)+90;
    let last=before, settled=0, grounded=0, unsupported=0, poolFrames=0, maxDrop=0;
    let arrived=false;
    const contacts=new Set();
    for(let tick=0;tick<steps;tick++){
      const a=body.translation(), dx=x-a.x, dz=z-a.z;
      const d=Math.hypot(dx,dz), move=Math.min(d,speed*dt);
      fall=Math.max(-15,fall-9.81*dt);
      const sx=d?dx*move/d:0, sz=d?dz*move/d:0;
      const input=limitStep(boundaries,a,sx,sz);
      walker.computeColliderMovement(capsule,{x:sx*input,y:fall*dt,z:sz*input});
      for(let k=0;k<walker.numComputedCollisions();k++){
        const hit=walker.computedCollision(k);
        if(hit?.collider) contacts.add(names.get(hit.collider.handle)??'unlabelled');
      }
      const h=walker.computedMovement();
      const output=limitStep(boundaries,a,h.x,h.z);
      body.setNextKinematicTranslation({x:a.x+h.x*output,y:a.y+h.y,z:a.z+h.z*output});
      const onGround=walker.computedGrounded();
      if(onGround){grounded++;fall=0;}else unsupported++;
      world.timestep=dt; world.step();
      const next=position(body.translation());
      maxDrop=Math.max(maxDrop,last[1]-next[1]);
      if(inPlan(pool.plan,next[0],next[2]) && (!withBoundary || boundaries.some(r=>insideInterior(r,next[0],next[2])))) poolFrames++;
      settled=Math.hypot(next[0]-last[0],next[1]-last[1],next[2]-last[2])<.002?settled+1:0;
      last=next;
      if(Math.hypot(x-next[0],z-next[2])<.05 && onGround){arrived=true;break;}
      if(settled>30 || next[1]<-34)break;
    }
    legs.push({target:[x,z],before,end:last,arrived,grounded,unsupported,poolFrames,maxDropM:+maxDrop.toFixed(5),
      contacts:[...contacts].sort()});
    if(!arrived)break;
  }
  return legs;
}
// Reach the pool from the same side as the browser reproduction. The dry route
// and intentional column probe use independent worlds; no collider is streamed.
const poolWalk=walk(scene(),[48.5,828.5],[[48.5,821],[53.61,821]]);
const dry=walk(scene(),[48.5,828.5],[[48.5,794],[54,794],[54,735],[54,726],[54,721],[54,714],[54,708],
  [54,714],[54,721],[54,726],[54,735],[54,794],[48.5,794],[48.5,828.5]]);
const col=c.volumes.find(v=>v.entity_id.endsWith('南门方柱') && v.plan.coordinates[0][0][0]>60);
const corners=col.plan.coordinates[0].slice(0,-1);
const [cx,cz]=corners.reduce(([x,z],[a,b])=>[x+a/corners.length,z-b/corners.length],[0,0]);
const column=walk(scene(),[cx,cz+2],[[cx,cz-.1]]);
const missingColumn=walk(scene({omitColumns:true}),[cx,cz+2],[[cx,cz-.1]]);
assert.ok(!column[0].arrived && column[0].contacts.includes(col.entity_id), 'keep the near column solid');
assert.ok(missingColumn[0].arrived, 'column test must catch an absent solid');
assert.ok(dry.length===14 && dry.every(leg=>leg.arrived && leg.unsupported===0 && leg.poolFrames===0),
  'selected dry round trip must stay grounded without entering the pool');
assert.ok(Math.hypot(dry.at(-1).end[0]-48.5,dry.at(-1).end[2]-828.5)<.05);
assert.ok(poolWalk[1].contacts.includes('authored-pool-rim'), 'must actually challenge the rim');
// Record entry and unsupported frames. This is an open issue, not a desired
// behavior assertion: a corrected traversal policy may keep the capsule dry.
let stairs;
if (withBoundary) {
  stairs=walk(scene(),[49,195],[[65,195]]);
  const entry=poolWalk[1];
  assert.equal(entry.unsupported,0,'must not fall into water');
  assert.equal(entry.poolFrames,0,'must not enter inside edge of coping');
  assert.ok(!entry.arrived && entry.end[0]>49.6 && Math.abs(entry.end[1]+15.58)<.05);
  assert.ok(stairs[0].arrived && stairs[0].unsupported===0 && Math.abs(stairs[0].end[1]-stairs[0].before[1]-4.86)<.03, JSON.stringify(stairs));
}
console.log(JSON.stringify({manifestSha:sha(manifestBytes),probes,rimHit,
  overhead:c.volumes.filter(v=>v.role==='overhead').length,
  solid:c.volumes.filter(v=>v.role==='solid').length,poolWalk,dry,column,missingColumn,...(stairs ? {stairs} : {})},null,2));
