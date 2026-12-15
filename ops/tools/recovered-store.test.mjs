import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recoveredStore } from './recovered-store.mjs';
test('local platform Blob reads restored values, rejects incomplete/duplicate data', async () => {
  const d = await mkdtemp(join(tmpdir(), 'studev-fixture-'));
  try {
    const path=join(d,'new.jsonl');
    const header={format:'studev-local-blob',version:1,records:2};
    const a={key:'platform-v1/x.json',json:{x:1}}, b={key:'platform-v1/y.json',json:{y:2}};
    const write=records=>writeFile(path,records.map(row=>JSON.stringify(row)).join('\n')+'\n');
    await write([header,a,b]);
    const store=await recoveredStore(path);
    assert.deepEqual(await store.get(a.key,{type:'json',consistency:'strong'}),a.json);
    assert.deepEqual((await store.list({prefix:'platform-v1/'})).blobs.map(x=>x.key),[a.key,b.key]);
    await write([header,a]);await assert.rejects(recoveredStore(path));
    await write([header,a,a]);await assert.rejects(recoveredStore(path));
  } finally { await rm(d,{recursive:true,force:true}); }
});
