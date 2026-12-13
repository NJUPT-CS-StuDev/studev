import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const src=(ref,name)=>stripTypeScriptTypes(execFileSync('git',['--no-lazy-fetch','show',ref+':src/campus/game-next/'+name+'.ts'],{encoding:'utf8'}));
const mod=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const manifestBytes=readFileSync(process.argv[2]);
const manifest=JSON.parse(manifestBytes);
assert.equal(createHash('sha256').update(manifestBytes).digest('hex'),'cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be');
const blocks=[...manifest.chunks,...manifest.models.map(r=>({...r,kind:'authored'}))];
const [x,,z]=manifest.preview_starts['south-gate'].position;
const [west,north,east,south]=manifest.terrain.bounds;
for(const ref of ['ca7e73b','911b245']){
 const streamUrl=mod(src(ref,'chunk-stream'));
 const {chunkStream,distanceToBounds}=await import(streamUrl);
 const {isInWalkSight}=await import(mod(src(ref,'visibility').replace("'./chunk-stream'","'"+streamUrl+"'")));
 const visible=box=>isInWalkSight(x,z,box,{yaw:0,verticalFov:65,aspect:1363/936});
 const requests=[],attached=[],held=new Map();
 let survey=false;
 const s=chunkStream(blocks,r=>{
  requests.push(r.file);
  return survey?new Promise(resolve=>held.set(r.file,()=>resolve(r.file))):Promise.resolve(r.file);
 },file=>attached.push(file));
 const step=async(o,t)=>{
  survey=o;
  const out=o?s.tick((west+east)/2,(north+south)/2,52,t,true):s.tick(x,z,52,t,false,visible);
  await Promise.resolve(); await Promise.resolve();
  return out;
 };
 for(let i=0;i<3;i++)await step(false,i*50);
 await step(true,150); await step(true,200);
 const initial=[...requests]; let state;
 for(let i=1;i<=600;i++)state=await step(false,200+i*50);
 const afterReturn=requests.length-initial.length;
 const heldBlocks=Array.from(held.keys(),file=>{
  const b=blocks.find(b=>b.file===file);
  return {file,distM:distanceToBounds(x,z,b.bounds),visible:visible(b.bounds)};
 });
 const n=requests.length;
 held.values().next().value(); await Promise.resolve();await Promise.resolve();
 await step(false,30250);
 console.log(JSON.stringify({ref,initial,heldBlocks,afterReturn,state,onRelease:requests.slice(n)}));
 assert.equal(afterReturn,ref==='ca7e73b'?48:0);
}
