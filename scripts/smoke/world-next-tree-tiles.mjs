import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const candidateDist=process.env.WORLD_NEXT_DIST??'dist';
const baselineDist=process.env.WORLD_NEXT_BASE_DIST;
const out=process.env.WORLD_NEXT_EVIDENCE;
const repeats=Number(process.env.WORLD_NEXT_REPEATS??'2');
assert.ok(out && Number.isInteger(repeats) && repeats>0);
const expected='cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be';
const assetRoot='world/next/assets/';
const manifestBytes=await readFile(join(candidateDist,assetRoot,'manifest.json'));
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(hash(manifestBytes),expected);
const manifest=JSON.parse(manifestBytes);
const refs=manifest.chunks.filter(r=>r.kind==='trees');
assert.equal(refs.length,38);
const inventories=await Promise.all(refs.map(async ref=>{
  const body=await readFile(join(candidateDist,assetRoot,ref.file));
  assert.equal(hash(body),ref.sha256);
  const {groups,positions_enu,tree_instances}=JSON.parse(body);
  assert.equal(groups.length+positions_enu.length,0);
  return [ref.file,tree_instances.rows.length];
}));
assert.equal(inventories.reduce((n,[,count])=>n+count,0),1702);
if(baselineDist) assert.equal(hash(await readFile(join(baselineDist,assetRoot,'manifest.json'))),expected);
const site=await serveWorld(candidateDist,'edgeone.json');
const base=baselineDist ? await serveWorld(baselineDist,'edgeone.json') : null;
const camera='[data-world-next][data-backend=webgl2]';
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
await mkdir(out,{recursive:true});
const result={manifest:expected,inventory:inventories,backend:'webgl2',localOnly:true,pairs:[],starts:[],sweeps:[]};
const save=()=>writeFile(join(out,'receipt.json'),JSON.stringify(result,null,2)+'\n');
try {
  async function open(server, id, north=false) {
    const page=await browser.newPage({viewport:{width:640,height:440},serviceWorkers:'block'});
    const errors=[], offset=server.transfers.length;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview')) errors.push(m.text());});
    await page.route('**/*',r=>{
      const url=new URL(r.request().url());
      if (url.origin!==server.origin) return r.abort();
      if(north&&url.pathname==='/world/next/assets/manifest.json') {
        return r.fulfill({json:{...manifest,preview_starts:{...manifest.preview_starts,'test-north':{
          position:[44,-16.9,-420],target:[44,-16.9,-421],vfov:65,
        }}}});
      }
      return r.continue();
    });
    const response=await page.goto(server.origin+'/world/next/?backend=webgl2&start='+id,{waitUntil:'domcontentloaded'});
    assert.equal(response.status(),200);
    const root=page.locator(camera);
    await root.waitFor({timeout:60000});
    const stats=await page.evaluate(()=>({ms:performance.now(),epoch:performance.timeOrigin}));
    const got=server.transfers.slice(offset).filter(r=>r.status===200&&r.finishedAt<=stats.epoch+stats.ms);
    const first={readyMs:Math.round(stats.ms),bytes:got.reduce((n,r)=>n+r.bytes,0),
      firstFrameTreeRequests:got.filter(r=>r.path.startsWith('/world/next/assets/trees/')).length};
    const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
    const walk=async()=>{
      const pos=await eye();
      const target=north ? [44,-16.9,-420] : manifest.preview_starts[id].position;
      assert.ok(Math.hypot(pos[0]-target[0],pos[2]-target[2])<.001);
      await root.locator('canvas').focus();
      await page.keyboard.down('w');
      try {
        await page.waitForFunction(([x,,z])=>{
          const [a,,b]=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
          return Math.hypot(x-a,z-b)>.17;
        },pos,{timeout:30000});
      } finally {await page.keyboard.up('w');}
      const end=await eye();
      return Math.hypot(end[0]-pos[0],end[2]-pos[2]);
    };
    return {page,root,errors,first,walk};
  }
  for(let round=1;round<=repeats;round++) {
    if(!base)break;
    const pair=round%2 ? [[base,'baseline'],[site,'candidate']] : [[site,'candidate'],[base,'baseline']];
    for(const [server,label] of pair) {
      const a=await open(server,'south-gate');
      assert.deepEqual(a.errors,[]);
      assert.equal(a.first.firstFrameTreeRequests,0);
      const row={round,label,...a.first};
      result.pairs.push(row);console.log(JSON.stringify(row));await save();
      await a.page.close();
    }
  }
  for(const id of process.env.WORLD_NEXT_SKIP_STARTS==='1' ? [] : ['south-gate','library','teaching-area','meiyuan']) {
    const a=await open(site,id);
    const walkedM=await a.walk();
    assert.deepEqual(a.errors,[]);
    assert.equal(a.first.firstFrameTreeRequests,0);
    result.starts.push({id,walkedM,...a.first});
    console.log(JSON.stringify(result.starts.at(-1))); await save();
    await a.page.close();
  }
  if(process.env.WORLD_NEXT_CHECK_ALL_TREES==='1') {
    // One regular start and one test-only start on the real northern terrain.
    // Only the spawn dictionary changes on loopback. Tree/terrain bytes,
    // routing and renderer are those actually shipped by the candidate.
    const rendered=new Set();
    for(const id of ['library','test-north']) {
      const a=await open(site,id,id==='test-north');
      const [x,,z]=id==='test-north' ? [44,-16.9,-420] : manifest.preview_starts[id].position;
      for(let i=0;i<4;i++) {
        if(i) {
          await a.page.mouse.move(150,300);
          await a.page.mouse.down();
          await a.page.mouse.move(464,300);
          await a.page.mouse.up();
        }
        const yaw=(id==='test-north'?0:Math.PI/2)+i*1.57;
        const needed=refs.filter(({bounds:[w,n,e,s]})=>{
          if(Math.hypot(Math.max(w-x,0,x-e),Math.max(n-z,0,z-s))>700)return false;
          const ex=(w+e)*.5-x,nz=(n+s)*.5-z,d=Math.hypot(ex,nz),radius=.5*Math.hypot(e-w,s-n);
          return d<=radius || (ex*Math.sin(yaw)-nz*Math.cos(yaw))/d>=
            Math.cos(Math.atan(Math.tan(65*Math.PI/360)*640/440)+Math.asin(radius/d)+.12);
        }).map(ref=>ref.file);
        await a.page.waitForFunction(needed=>{
          const root=document.querySelector('[data-world-next]');
          const loaded=new Set(JSON.parse(root.dataset.treeTiles??'[]'));
          return needed.every(file=>loaded.has(file));
        },needed,{timeout:180000});
        const tiles=JSON.parse(await a.root.getAttribute('data-tree-tiles')??'[]');
        tiles.forEach(file=>rendered.add(file));
        const row={id,heading:i,tiles,uniqueAcrossViews:rendered.size};
        result.sweeps.push(row); console.log(JSON.stringify({...row,tiles:tiles.length}));await save();
      }
      assert.deepEqual(a.errors,[]);
      await a.page.close();
    }
    assert.deepEqual([...rendered].sort(),refs.map(r=>r.file).sort());
  }
} finally { await browser.close(); await site.close(); await base?.close(); }
