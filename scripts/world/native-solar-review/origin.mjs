import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {serveWorld} from './world-origin.mjs';
const base=process.argv[2],head='dist';
const digest=b=>createHash('sha256').update(b).digest('hex');
async function inventory(root,dir){
  const result={};
  for(const name of (await readdir(join(root,dir),{recursive:true,withFileTypes:true})).filter(e=>e.isFile())){
    const path=join(name.parentPath,name.name);
    result[path.slice(root.length+1)]=digest(await readFile(path));
  }
  return result;
}
const assetRoots=['world/next/assets','world/assets'];
const counts={};
for(const dir of assetRoots){
  const first=await inventory(base,dir),last=await inventory(head,dir);
  assert.deepEqual(first,last);counts[dir]=Object.keys(first).length;
}
for(const file of ['world/release.json','edgeone.json','world/runtime/index.html']){
  assert.deepEqual(await readFile(join(base,file)),await readFile(join(head,file)),file);
}
const oldRoute=async root=>(await readFile(join(root,'world/index.html'),'utf8')).replace(/(<astro-island uid=")[^"]+"/g,'$1UID"');
assert.equal(await oldRoute(base),await oldRoute(head),'old route except build-local island UID');
const a=await serveWorld(base,join(base,'edgeone.json')),b=await serveWorld(head,join(head,'edgeone.json'));
const response={};
try {
  const keys=['Cross-Origin-Opener-Policy','Cross-Origin-Embedder-Policy','Document-Isolation-Policy'];
  for(const p of ['/world/','/world/?embed=app','/world/runtime/','/world/next/','/world/next/probe/']){
    const read=async h=>{
      const r=await fetch(h.origin+p);
      return [r.status,...keys.map(k=>r.headers.get(k))];
    };
    const x=await read(a),y=await read(b);
    assert.deepEqual(x,y);
    assert.deepEqual(y,p.startsWith('/world/next/')?[200,null,null,null]:
      [200,'same-origin','require-corp','isolate-and-require-corp']);
    response[p]=y;
  }
  console.log(JSON.stringify({counts,unchangedFiles:['world/release.json','edgeone.json','world/runtime/index.html'],response},null,2));
}finally{await a.close();await b.close();}
