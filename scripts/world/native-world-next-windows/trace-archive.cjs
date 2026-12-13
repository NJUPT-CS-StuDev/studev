'use strict';
// Cold capture only. The compressed archive keeps exact CDP event batches (not a summary).
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');
const {TextDecoder} = require('node:util');
const {reduceTrace,encodeTrace} = require('./extract.cjs');

const LIMIT = 384 * 1024 * 1024;
const schema = 'webview2-cdp-trace-archive/1';
const sha = b => createHash('sha256').update(b).digest('hex');
const fingerprint = b => ({bytes:b.length,sha256:sha(b)});
const endings = {archive:'-trace.jsonl.gz',lock:'-trace-lock.json',summary:'-presentation.json'};
function fail(message) { throw Error(message); }

function readBounded(file, ceiling=LIMIT) {
  const size=fs.statSync(file).size;
  if (size<1 || size>ceiling) fail('Trace or lock size outside allowed range');
  return fs.readFileSync(file);
}
function verify(bytes, expected, label) {
  if (!expected || !Number.isSafeInteger(expected.bytes) || expected.bytes!==bytes.length ||
      typeof expected.sha256!=='string' || expected.sha256!==sha(bytes)) fail(label+' hash or length mismatch');
}
function replay(prefix) {
  const lock = JSON.parse(readBounded(prefix+endings.lock,4096).toString('utf8'));
  if(lock.schema!==schema) fail('Unknown trace archive format');
  const packed = readBounded(prefix+endings.archive);
  verify(packed,lock.gzip,'Compressed trace');
  if (!Number.isSafeInteger(lock.raw?.bytes) || lock.raw.bytes<1 || lock.raw.bytes>LIMIT)
    fail('Declared trace size outside allowed range');
  const raw = gunzipSync(packed,{maxOutputLength:lock.raw.bytes});
  verify(raw,lock.raw,'Raw trace');
  const events = new TextDecoder('utf-8',{fatal:true}).decode(raw);
  return encodeTrace(reduceTrace(events));
}
function pack(source,prefix) {
  const raw=readBounded(source);
  const gzip=gzipSync(raw,{level:6});
  if(gzip.length>LIMIT) fail('Compressed trace exceeds allowed range');
  const lock={schema,raw:fingerprint(raw),gzip:fingerprint(gzip)};
  // Existing evidence is never overwritten. Retain and verify the raw archive
  // even if reduction can fail, so a later reader can inspect the source.
  fs.writeFileSync(prefix+endings.archive,gzip,{flag:'wx'});
  fs.writeFileSync(prefix+endings.lock,JSON.stringify(lock,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(prefix+endings.summary,replay(prefix),{flag:'wx'});
}
if(require.main===module) {
  const [verb,first,second,...rest]=process.argv.slice(2);
  try {
    if(verb==='pack' && first && second && !rest.length) pack(first,second);
    else if(verb==='replay' && first && !second) process.stdout.write(replay(first));
    else fail('Usage: node trace-archive.cjs pack RAW PREFIX | replay PREFIX');
  } catch(err) {
    console.error('Unverified trace: '+(err.code || err.message));
    process.exitCode=2;
  }
}
module.exports={pack,replay};
