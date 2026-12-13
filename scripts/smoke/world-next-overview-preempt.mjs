import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

// Delay two real far tiles before leaving the survey; never substitute asset bytes.
const dist=process.env.WORLD_NEXT_DIST??'dist';
const out=process.env.WORLD_NEXT_EVIDENCE;
const preempt=process.env.WORLD_NEXT_EXPECT_PREEMPT!=='0';
assert.ok(out);
const prefix='/world/next/assets/';
const raw=await readFile(join(dist,prefix,'manifest.json'));
const hash=createHash('sha256').update(raw).digest('hex');
assert.equal(hash,'cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be');
const pack=JSON.parse(raw);
const refs=new Map(pack.chunks.map(b=>[b.file,b]));
const [x,,z]=pack.preview_starts.meiyuan.position;
const distance=([w,n,e,s])=>Math.hypot(Math.max(w-x,0,x-e),Math.max(n-z,0,z-s));
const site=await serveWorld(dist,'edgeone.json');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN, headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
let letFarFinish;
const farGate=new Promise(resolve=>letFarFinish=resolve);
const held=[],farAborted=[],near=[],errors=[];
let left=false, released=false;
await mkdir(out,{recursive:true});
try {
  const page=await browser.newPage({viewport:{width:720,height:470},serviceWorkers:'block'});
  page.on('requestfailed',r=>{
    const file=new URL(r.url()).pathname.slice(prefix.length);
    if(held.includes(file))farAborted.push(file);
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==site.origin)return r.abort();
    const file=url.pathname.startsWith(prefix) && url.pathname.slice(prefix.length);
    const block=refs.get(file);
    if(block && block.kind!=='overview') {
      const d=distance(block.bounds);
      if(!left && held.length<2 && d>200 && ['terrain','skeleton'].includes(block.kind)) {
        held.push(file);
        await farGate;
      }
      if(left && !released && d<=52 && ['terrain','skeleton'].includes(block.kind))near.push(file);
    }
    try {await r.continue();} catch(error) {if(!held.includes(file)) throw error;}
  });
  const root=page.locator('[data-world-next]');
  const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
  await page.addInitScript(()=>{
    // Enter the alternate view as soon as the first walking frame exists,
    // before any walking-frame streaming dispatch. Human-like input is used on return.
    const observer=new MutationObserver(()=>{
      const root=document.querySelector('[data-world-next]');
      if(root?.dataset.backend) {
        observer.disconnect();
        root.querySelector('[data-mode=overview]').click();
      }
    });
    observer.observe(document,{attributes:true,subtree:true,attributeFilter:['data-backend']});
  });
  assert.equal((await page.goto(site.origin+'/world/next/?start=meiyuan&backend=webgl2',{waitUntil:'domcontentloaded'})).status(),200);
  await page.waitForFunction(()=>document.querySelector('[data-world-next]').dataset.overviewLayers==='geometry',null,{timeout:90000});
  const limit=Date.now()+90000;
  while(held.length<2) {
    assert.ok(Date.now()<limit,'did not hold both real far tiles');
    await page.waitForTimeout(75);
  }
  const before=await eye();
  left=true;
  await page.locator('[data-mode=walk]').click();
  const stop=Date.now()+(preempt?20000:4500);
  while(Date.now()<stop && (near.length===0 || (preempt && farAborted.length<2)))await page.waitForTimeout(75);
  const nearBeforeRelease=[...near];
  const abortedBeforeRelease=[...farAborted];
  await root.locator('canvas').focus();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(([x,,z])=>{
      const pos=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
      return Math.hypot(pos[0]-x,pos[2]-z)>.10;
    },before,{timeout:25000});
  } finally {await page.keyboard.up('w');}
  const after=await eye();
  const report={hash,preempt,held,nearBeforeRelease,abortedBeforeRelease,
    walkedM:Math.hypot(after[0]-before[0],after[2]-before[2]),errors};
  await writeFile(join(out,'preempt.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
  if(preempt) {
    assert.ok(nearBeforeRelease.length>0,'walking request was blocked by survey slots');
    assert.deepEqual(new Set(abortedBeforeRelease),new Set(held),'both far requests must be cancelled');
  } else assert.deepEqual(nearBeforeRelease,[],'old behavior should be blocked by the two survey slots');
  assert.deepEqual(errors,[]);
} finally {
  released=true;
  letFarFinish();
  await browser.close();
  await site.close();
}
