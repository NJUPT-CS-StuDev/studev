import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveWorld } from './world-origin.mjs';

test('production test origin uses only configured headers, byte ranges and real files', async t=>{
 const tmp=await mkdtemp(join(tmpdir(),'world-origin-'));
 t.after(()=>rm(tmp,{recursive:true,force:true}));
 await Promise.all([mkdir(join(tmp,'world')),mkdir(join(tmp,'map'))]);
 await writeFile(join(tmp,'world/index.html'),'world');await writeFile(join(tmp,'map/index.html'),'map');
 await writeFile(join(tmp,'world/sample.pack'),'0123456789');
 const config=join(tmp,'edgeone.json');
 await writeFile(config,JSON.stringify({headers:[{source:'/world/*',headers:[{key:'X-Test',value:'world'}]}]}));
 const site=await serveWorld(tmp,config);t.after(()=>site.close());
 const w=await fetch(site.origin+'/world/');assert.equal(w.headers.get('x-test'),'world');
 assert.equal(w.headers.get('cross-origin-opener-policy'),null);assert.equal(await w.text(),'world');
 const m=await fetch(site.origin+'/map/');assert.equal(m.headers.get('x-test'),null);
 const r=await fetch(site.origin+'/world/sample.pack',{headers:{Range:'bytes=3-5'}});
 assert.equal(r.status,206);assert.equal(await r.text(),'345');assert.equal(r.headers.get('Content-Range'),'bytes 3-5/10');
 assert.equal((await fetch(site.origin+'/world/missing.wasm')).status,404);
 assert.equal((await fetch(site.origin+'/world/sample.pack',{headers:{Range:'bytes=0-1,4-9'}})).status,416);
 assert.equal(site.transfers.find(rec=>rec.status===206)?.bytes,3);assert.equal(site.files.find(f=>f.path.endsWith('.pack')).bytes,10);
});
