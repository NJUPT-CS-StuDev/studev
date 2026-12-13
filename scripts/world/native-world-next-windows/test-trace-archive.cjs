'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {gunzipSync,gzipSync} = require('node:zlib');
const {test} = require('node:test');
const {pack,replay} = require('./trace-archive.cjs');
const bytes = (...batches) => Buffer.from(batches.map(value=>JSON.stringify({value})).join('\r\n')+'\r\n');
const mark = {name:'scene:first-render',cat:'blink.user_timing',ts:100000,pid:11,args:{data:{startTime:100}}};
const event = (name,ph,ts,id,pid=11,args={})=>({name,ph,ts,pid,id2:{local:id},args,cat:'benchmark'});
const chain = (id,ts,state='STATE_PRESENTED_ALL',pid=11)=>[
  event('PipelineReporter','b',ts,id,pid,{frame_reporter:{state}}),
  event('SubmitCompositorFrameToPresentationCompositorFrame','b',ts+100,id,pid),
  event('SwapEndToPresentationCompositorFrame','e',ts+300,id,pid),
  event('PipelineReporter','e',ts+301,id,pid)
];
const raw = bytes([mark,...chain('1',101000)],[
  ...chain('2',103000,'STATE_DROPPED'),...chain('1',104000,'STATE_PRESENTED_ALL',12),
  event('Display::FrameDisplayed','I',101300,'0',33),
  event('FramePresented','I',103300,'0',33,{environment:'browser'})
]);
const hash = b=>createHash('sha256').update(b).digest('hex');
function fixture(t, source=raw) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'trace-archive-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const input=path.join(dir,'source.trace'), prefix=path.join(dir,'W1-webgpu');
  fs.writeFileSync(input,source);
  return {input,prefix,archive:prefix+'-trace.jsonl.gz',lock:prefix+'-trace-lock.json',
    presentation:prefix+'-presentation.json'};
}

test('preserves exact source across batches and Windows CRLF; replays without original', t=>{
  const f=fixture(t); pack(f.input,f.prefix);
  fs.unlinkSync(f.input);
  assert.deepEqual(gunzipSync(fs.readFileSync(f.archive)),raw);
  const stored=fs.readFileSync(f.presentation,'utf8');
  assert.equal(replay(f.prefix),stored);
  const derived=JSON.parse(stored);
  assert.deepEqual(derived.marks['first-render'],{ts:100000,offset:100,pid:11});
  assert.deepEqual(derived.displayed,[101300]);
  assert.deepEqual(derived.reported,[[103300,'browser']]);
  assert.deepEqual(derived.frames,[
    {started:101000,state:'STATE_PRESENTED_ALL',submit:101100,present:101300,ended:101301},
    {started:103000,state:'STATE_DROPPED',submit:103100,present:103300,ended:103301}
  ]);
});

test('rejects compressed corruption before decompression', t=>{
  const f=fixture(t); pack(f.input,f.prefix);
  const packed=fs.readFileSync(f.archive); packed[14] ^= 1; fs.writeFileSync(f.archive,packed);
  assert.throws(()=>replay(f.prefix),/Compressed trace hash or length mismatch/);
});

test('rejects valid recompression containing different raw bytes even if gzip lock is updated', t=>{
  const f=fixture(t); pack(f.input,f.prefix);
  const packed=gzipSync(Buffer.from(raw.toString().replace('101300','101301')));
  fs.writeFileSync(f.archive,packed);
  const lock=JSON.parse(fs.readFileSync(f.lock));
  lock.gzip={bytes:packed.length,sha256:hash(packed)};
  fs.writeFileSync(f.lock,JSON.stringify(lock));
  assert.throws(()=>replay(f.prefix),/Raw trace hash or length mismatch/);
});

test('rejects an excessive decompressed length declaration', t=>{
  const f=fixture(t); pack(f.input,f.prefix);
  const lock=JSON.parse(fs.readFileSync(f.lock));
  lock.raw.bytes=500*1024*1024;
  fs.writeFileSync(f.lock,JSON.stringify(lock));
  assert.throws(()=>replay(f.prefix),/Declared trace size/);
});

test('preserves incomplete trace for diagnosis but does not fabricate a presentation file', t=>{
  const broken=Buffer.from('{"value":[]}\n{"incomplete":true}\n');
  const f=fixture(t,broken);
  assert.throws(()=>pack(f.input,f.prefix),/Missing trace event batch/);
  assert.deepEqual(gunzipSync(fs.readFileSync(f.archive)),broken);
  assert.equal(fs.existsSync(f.presentation),false);
});

test('does not overwrite an existing trace bundle',t=>{
  const f=fixture(t); pack(f.input,f.prefix);
  const packed = fs.readFileSync(f.archive);
  assert.throws(()=>pack(f.input,f.prefix),{code:'EEXIST'});
  assert.deepEqual(fs.readFileSync(f.archive),packed);
});
