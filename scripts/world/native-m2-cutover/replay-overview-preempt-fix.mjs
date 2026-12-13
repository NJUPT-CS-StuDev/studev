import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const bytes=readFileSync(process.argv[2]);
assert.equal(createHash('sha256').update(bytes).digest('hex'),
  'cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be');
const m=JSON.parse(bytes);
const blocks=[...m.chunks,...m.models.map(r=>({...r,kind:'authored'}))];
const [x,,z]=m.preview_starts['south-gate'].position;
const [w,n,e,s]=m.terrain.bounds;
const data=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const source=(ref,file)=>stripTypeScriptTypes(execFileSync('git',['--no-lazy-fetch','show',
  ref+':src/campus/game-next/'+file+'.ts'],{encoding:'utf8'}));
for(const ref of ['911b245','b779eff']){
  const streamSource=data(source(ref,'chunk-stream'));
  const {chunkStream}=await import(streamSource);
  const {isInWalkSight}=await import(data(source(ref,'visibility').replace("'./chunk-stream'","'"+streamSource+"'")));
  const visible=box=>isInWalkSight(x,z,box,{yaw:0,verticalFov:65,aspect:1363/936});
  const requested=[], attached=[], held=[];
  let inSurvey=false, holdSurvey=true;
  const stream=chunkStream(blocks,(block,signal)=>{
    requested.push(block.file);
    if(!inSurvey || !holdSurvey) return Promise.resolve(block.file);
    // Deliberately ignore abort in the producer: delivery from a canceled
    // generation can still race completion. The scheduler must discard it.
    return new Promise(resolve=>held.push({file:block.file,signal,resolve}));
  },file=>attached.push(file));
  async function step(survey,t){
    inSurvey=survey;
    const state=survey?stream.tick((w+e)/2,(n+s)/2,52,t,true):stream.tick(x,z,52,t,false,visible);
    await Promise.resolve(); await Promise.resolve();
    return state;
  }
  for(let i=0;i<3;i++) await step(false,i*50);
  await step(true,150); await step(true,200);
  assert.deepEqual(held.map(h=>h.file),['terrain/-1_0.json','terrain/-2_0.json']);
  const start=requested.length;
  const atReturn=await step(false,250);
  const firstReturn=requested.slice(start);
  const canceled=held.filter(h=>h.signal?.aborted===true).map(h=>h.file);
  if(ref==='911b245'){
    assert.equal(firstReturn.length,0); assert.equal(canceled.length,0);
    console.log(JSON.stringify({ref,firstReturn,canceled,atReturn}));
    continue;
  }
  assert.equal(canceled.length,2);
  assert.ok(firstReturn.length>0);
  assert.ok(firstReturn.every(file=>!held.some(h=>h.file===file)));
  for(const h of held)h.resolve(h.file);
  await Promise.resolve(); await Promise.resolve();
  const afterLate=await step(false,300);
  assert.equal(afterLate.failed,0); assert.equal(afterLate.terminal,false);
  assert.ok(held.every(h=>!attached.includes(h.file)));
  assert.equal(new Set(attached).size,attached.length);
  holdSurvey=false;
  let filled;
  for(let i=0;i<1000;i++){
    filled=await step(true,350+i*16);
    if(filled.loaded===239&&filled.pending===0)break;
  }
  assert.deepEqual(filled,{loaded:239,pending:0,failed:0,terminal:false});
  assert.equal(attached.filter(file=>m.chunks.some(c=>c.file===file&&c.kind==='trees')).length,38);
  assert.equal(new Set(attached).size,239);
  assert.equal(requested.includes('overview/campus.json'),false);
  const back=await step(false,17000);
  assert.deepEqual(back,filled);
  console.log(JSON.stringify({ref,firstReturn,canceled,atReturn,afterLate,filled,back}));
}
