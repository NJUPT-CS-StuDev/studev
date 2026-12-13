import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';
const {WORLD_CONTACT_EVIDENCE:evidence,WORLD_CONTACT_POSES:poses,WORLD_CONTACT_DIST:dist,
  WORLD_CONTACT_BASE_ASSETS:official,WORLD_CONTACT_NEW_ASSETS:rebuilt} = process.env;
assert.ok(evidence && poses && dist && official && rebuilt);
await mkdir(evidence,{recursive:true});
const inputs=JSON.parse(await readFile(poses,'utf8'));
const site=await serveWorld(dist,'edgeone.json');
const assetPrefix='/world/next/assets/';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const expected={baseline:'cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be',
  candidate:'1a167ef7a11480800ec423fbf085594acea3e058ee1a61e6187656b57a306634'};
const modes=process.env.WORLD_CONTACT_MODES?.split(',')??['baseline','candidate','old-hull'];
const rows=[];
const oldHull=await readFile(join(official,'teach2-south.glb'));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const out=join(evidence,'contact-screens');
await mkdir(out,{recursive:true});
const plan=inputs.teaching['teach-2'].pose;
const ratio=(17-2)/17;
const dest=[0,2].map(axis=>plan.position[axis]+ratio*(plan.target[axis]-plan.position[axis]));
const cases=modes.map(tag=>[tag,'teach-2-approach',{pose:plan,dest},true]);
try{
for(const [tag,name,{pose,dest},walk] of cases) {
  const dir=tag==='baseline'?official:rebuilt;
  const body=await readFile(join(dir,'manifest.json'));
  assert.equal(sha(body),expected[tag==='old-hull'?'candidate':tag]);
  const j=JSON.parse(body);
  if(tag==='old-hull') j.contact_audit_hull={file:'teach2-contact-hull.glb',sha256:sha(oldHull)};
  j.preview_starts={...j.preview_starts,'case':pose};
  const received=new Set(),errors=[];
  const page=await browser.newPage({viewport:{width:800,height:500},serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview'))errors.push(m.text());});
  page.on('response',r=>{if(r.status()===200 && new URL(r.url()).pathname.startsWith(assetPrefix)) received.add(new URL(r.url()).pathname.slice(assetPrefix.length));});
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==site.origin)return r.abort();
    if(url.pathname===assetPrefix+'manifest.json')return r.fulfill({json:j});
    if(url.pathname===assetPrefix+'teach2-contact-hull.glb')return r.fulfill({body:oldHull});
    if(tag!=='baseline' && url.pathname.startsWith(assetPrefix)){
      const file=url.pathname.slice(assetPrefix.length);
      if(!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|glb)$/.test(file))return r.continue();
      return r.fulfill({path:join(dir,file)});
    }
    return r.continue();
  });
  const row={name,tag,manifest:sha(body),pose,errors};
  rows.push(row);
  try {
    assert.equal((await page.goto(site.origin+'/world/next/?start=case&backend=webgl2',{waitUntil:'domcontentloaded'})).status(),200);
    const root=page.locator('[data-world-next][data-backend=webgl2]');
    await root.waitFor({timeout:90000});
    const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
    const start=await eye();
    row.start=start;
    assert.ok(Math.hypot(start[0]-pose.position[0],start[2]-pose.position[2])<.001,'wrong test start');
    if(walk) {
      const d=Math.hypot(dest[0]-start[0],dest[1]-start[2]);
      const heading=[(dest[0]-start[0])/d,(dest[1]-start[2])/d];
      row.segmentM=d;
      await root.locator('canvas').screenshot({path:join(out,name+'-'+tag+'-before.png')});
      await root.locator('canvas').focus();
      await page.keyboard.down('w');
      try{
        await page.waitForFunction(({a,u,d})=>{
          const e=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
          return (e[0]-a[0])*u[0]+(e[2]-a[2])*u[1]>=d+.03;
        },{a:start,u:heading,d},{timeout:120000});
        row.crossed=true;
      } catch {
        row.crossed=false;
      } finally {await page.keyboard.up('w');}
      row.end=await eye();
      row.steps=JSON.parse(await root.getAttribute('data-contact-audit')??'[]');
      assert.ok(row.steps.length, 'No contact trace in compiled browser');
      row.alongM=(row.end[0]-start[0])*heading[0]+(row.end[2]-start[2])*heading[1];
      row.lateralM=Math.abs((row.end[0]-start[0])*heading[1]-(row.end[2]-start[2])*heading[0]);
    } else {
      await page.waitForFunction(()=>{
        const d=document.querySelector('[data-world-next]').dataset;
        return JSON.parse(d.blocks??'{}').pending===0&&JSON.parse(d.treeTiles??'[]').length>0;
      },null,{timeout:120000});
    }
    await root.locator('canvas').screenshot({path:join(out,name+'-'+tag+'.png'),timeout:45000});
    row.blocks=JSON.parse(await root.getAttribute('data-blocks'));
    row.files=[...received].sort();
    assert.deepEqual(errors,[]);
  } catch(e) {
    row.failure=String(e);
  } finally {
    await page.close();
    await writeFile(join(evidence,'receipt-contacts-'+modes.join('-')+'.json'),JSON.stringify(rows,null,2)+'\n');
    console.log(JSON.stringify({name,tag,walk,alongM:row.alongM,errors,failure:row.failure,blocks:row.blocks}));
  }
}
}finally{await browser.close();await site.close();}
