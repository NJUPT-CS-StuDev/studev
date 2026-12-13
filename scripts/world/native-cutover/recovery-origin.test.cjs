'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {once}=require('node:events');
const {test}=require('node:test');
const {createOrigin}=require('./recovery-origin.cjs');
const hash=s=>createHash('sha256').update(s).digest('hex');

test('loopback locks exact inputs and isolates manifest faults from HTML and assets',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'world-recovery-'));
  const preview=path.join(dir,'world/next');
  fs.mkdirSync(path.join(preview,'assets'),{recursive:true});
  fs.writeFileSync(path.join(preview,'index.html'),'<canvas>preview</canvas>');
  fs.writeFileSync(path.join(preview,'assets/manifest.json'),'{"world":2}');
  fs.writeFileSync(path.join(preview,'assets/test.json'),'{"other":true}');
  const mode=path.join(dir,'mode.txt');
  const lock={page:hash('<canvas>preview</canvas>'),manifest:hash('{"world":2}')};
  assert.throws(()=>createOrigin(dir,mode,{...lock,page:'0'.repeat(64)}),/mismatch/);
  const server=createOrigin(dir,mode,lock,450);
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const get=p=>fetch(url+p);
  fs.writeFileSync(mode,'fail');
  const html=await get('/world/next/?embed=app');
  assert.equal(html.status,200);
  assert.equal(html.headers.get('cache-control'),'no-store');
  assert.equal(await html.text(),'<canvas>preview</canvas>');
  assert.equal((await get('/world/next/assets/manifest.json')).status,503);
  assert.equal((await get('/world/next/assets/test.json')).status,200);
  assert.equal((await get('/world/')).status,404);
  assert.equal((await get('/mode.txt')).status,404);
  assert.equal((await fetch(url+'/world/next/',{method:'POST'})).status,400);

  fs.writeFileSync(mode,'hold');
  // Wait for the server to accept this request before switching the mode.
  const requested=new Promise(resolve=>server.once('request',resolve));
  let done=false;
  const hanging=get('/world/next/assets/manifest.json').then(r=>{done=true;return r;});
  await requested;
  fs.writeFileSync(mode,'ok');
  const fresh=await get('/world/next/assets/manifest.json');
  assert.equal(fresh.status,200);
  assert.equal(await fresh.text(),'{"world":2}');
  assert.equal(done,false);
  assert.equal((await hanging).status,503);
});
