// Run the existing native-probe and page tests on the same local dist.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveWorld } from '../../smoke/world-origin.mjs';

const [dist='dist', output='build/native-ready-review'] = process.argv.slice(2);
await mkdir(output,{recursive:true});
const server=await serveWorld(resolve(dist),resolve('edgeone.json'));
try {
  const headers = path => fetch(new URL(path,server.origin),{method:'HEAD'});
  const [legacy,embed]=await Promise.all([headers('/world/'),headers('/world/next/?embed=app')]);
  assert.equal(legacy.status,200);
  assert.equal(embed.status,200);
  for(const [name,value] of Object.entries({
    'cross-origin-opener-policy':'same-origin',
    'cross-origin-embedder-policy':'require-corp',
    'document-isolation-policy':'isolate-and-require-corp',
  })){
    assert.equal(legacy.headers.get(name),value);
    assert.equal(embed.headers.get(name),null);
  }
  for(const f of ['check-ready.cjs','check-page.cjs']){
    const p=spawn(process.execPath,[fileURLToPath(new URL(f,import.meta.url)),server.origin,resolve(output)],
      {stdio:'inherit',env:{...process.env,SCREENSHOTS:'1'}});
    const [code,signal]=await once(p,'exit');
    assert.equal(code,0,`${f} failed: ${code ?? signal}`);
  }
} finally { await server.close(); }
