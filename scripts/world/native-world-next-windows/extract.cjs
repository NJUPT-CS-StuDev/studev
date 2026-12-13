'use strict';
const fs = require('node:fs');
const interesting = new Set(['SwapEndToPresentationCompositorFrame','SubmitCompositorFrameToPresentationCompositorFrame','PipelineReporter']);
function reduceTrace(raw) {
  const result = {marks: Object.create(null),markCounts: Object.create(null),displayed: [],reported: [],frames:[]};
  const entries = [], opened = new Map();
  for (const line of raw.trim().split(/\r?\n/)) {
    if (!line) continue;
    const chunk=JSON.parse(line);
    if (!Array.isArray(chunk.value)) throw Error('Missing trace event batch');
    for(const e of chunk.value) {
      if(e.name==='Display::FrameDisplayed') result.displayed.push(e.ts);
      if(e.name==='FramePresented') result.reported.push([e.ts,e.args?.environment]);
      if(e.name.startsWith('scene:') && e.cat.includes('blink.user_timing')) {
        const name=e.name.slice(6);
        result.markCounts[name]=(result.markCounts[name]??0)+1;
        result.marks[name]={ts:e.ts,offset:e.args?.data?.startTime,pid:e.pid};
      }
      if(interesting.has(e.name))entries.push(e);
    }
  }
  const pid = result.marks['first-render']?.pid;
  for (const e of entries.filter(e=>e.pid===pid).sort((a,b)=>a.ts-b.ts)) {
    const key = e.id2?.local ?? e.id2?.global ?? e.id;
    if(e.name === 'PipelineReporter' && e.ph==='b') {
      opened.set(key,{started:e.ts,state:e.args?.frame_reporter?.state});
    }
    const v = opened.get(key);
    if(!v)continue;
    if(e.name==='SubmitCompositorFrameToPresentationCompositorFrame' && e.ph==='b')v.submit=e.ts;
    if(e.name==='SwapEndToPresentationCompositorFrame' && e.ph==='e')v.present=e.ts;
    if(e.name==='PipelineReporter' && e.ph==='e') {
      v.ended=e.ts;result.frames.push(v); opened.delete(key);
    }
  }
  for (const k of ['displayed','reported']) result[k].sort((a,b)=>(k==='reported'?a[0]-b[0]:a-b));
  return result;
}
function encodeTrace(result) {
  return JSON.stringify(result)+'\n';
}
if (require.main===module) {
  const [trace,output]=process.argv.slice(2);
  const result=reduceTrace(fs.readFileSync(trace,'utf8'));
  fs.writeFileSync(output,encodeTrace(result));
  console.log('Renderer presentation trace: '+result.frames.length+' reports; '+result.displayed.length+' display events.');
}
module.exports={reduceTrace,encodeTrace};
