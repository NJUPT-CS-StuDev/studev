import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const out=process.env.WORLD_NEXT_EVIDENCE;
const prefix='/world/next/assets/';
const digest=data=>createHash('sha256').update(data).digest('hex');
const manifest='cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be';
const sites=[
  ['stone',process.env.WORLD_NEXT_BASE_DIST,false],
  ['paint',process.env.WORLD_NEXT_DIST??'dist',true],
];
assert.ok(out && sites[0][1], 'Use two production builds staged with official v0.2.1');
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
const results=[];
await mkdir(out,{recursive:true});
try {
  for(const [tag,dist,painted] of sites) {
    const dir=join(dist,'world/next/assets');
    const bytes=await readFile(join(dir,'manifest.json'));
    assert.equal(digest(bytes),manifest,'smoke must use official v0.2.1');
    const pack=JSON.parse(bytes);
    const ground=await readFile(join(dir,pack.context.file));
    assert.equal(digest(ground),pack.context.sha256);
    const painter=JSON.parse(ground).riser_paint;
    assert.equal(painter.rows.length,36);
    assert.equal(painter.triangles.length,72);
    const server=await serveWorld(dist,'edgeone.json');
    const page=await browser.newPage({viewport:{width:960,height:600},serviceWorkers:'block'});
    const errors=[], loaded=new Set();
    try{
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview')) errors.push(m.text());});
      page.on('response',r=>{if(r.ok()) loaded.add(new URL(r.url()).pathname);});
      await page.route('**/*',r=>new URL(r.request().url()).origin===server.origin?r.continue():r.abort());
      const root=page.locator('[data-world-next][data-backend='+backend+']');
      assert.equal((await page.goto(server.origin+'/world/next/?start=library&backend='+backend,{waitUntil:'domcontentloaded'})).status(),200);
      await root.waitFor({timeout:90000});
      assert.equal(await root.getAttribute('data-riser-paint'),painted?'36':null);
      const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
      const initial=await eye(), spawn=pack.preview_starts.library.position;
      assert.ok(Math.hypot(initial[0]-spawn[0],initial[2]-spawn[2])<.001);
      const first=await root.locator('canvas').screenshot({path:join(out,tag+'-ready.png'),timeout:60000});
      const modelPaths=pack.models.map(model=>prefix+model.file);
      await page.waitForFunction(paths=>{
        const completed=new Set(performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname));
        const state=JSON.parse(document.querySelector('[data-world-next]').dataset.blocks??'{}');
        return paths.every(path=>completed.has(path)) && state.loaded>=paths.length && !state.terminal;
      },modelPaths,{timeout:120000});
      // A request ending is not evidence that its mesh appeared on the canvas.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const settled=await eye();
      const photo=await root.locator('canvas').screenshot({path:join(out,tag+'-start.png'),timeout:60000});
      await root.locator('canvas').focus();
      await page.keyboard.down('w');
      try{
        await page.waitForFunction(x=>Number(document.querySelector('[data-world-next]').dataset.eye.split(',')[0])-x>.30,
          initial[0],{timeout:30000});
      }finally{await page.keyboard.up('w');}
      const end=await eye();
      assert.deepEqual(errors,[]);
      assert.ok(modelPaths.every(path=>loaded.has(path)),'an authored model request failed');
      results.push({tag,initial,settled,end,walkedM:end[0]-initial[0],risers:painted?36:0,screenshotSha256:digest(photo),
        readyScreenshotSha256:digest(first),sceneAssetsLoaded:modelPaths.every(path=>loaded.has(path)),errors});
      await writeFile(join(out,'receipt.json'),JSON.stringify({backend,manifest,groundSha256:digest(ground),results},null,2)+'\n');
    } finally{await page.close();await server.close();}
  }
  // The first physics step can leave the camera a few mm into its settling
  // motion. Verify the published planar spawn at readiness and compare all
  // three axes after attachments have given the stationary body time to settle.
  for(const {initial,settled} of results)
    assert.ok(Math.hypot(initial[0]-settled[0],initial[2]-settled[2])<.001,'idle spawn drift');
  assert.ok(Math.hypot(...results[0].settled.map((n,i)=>n-results[1].settled[i]))<.001,'settled spawn changed');
  console.log(JSON.stringify(results));
} finally {await browser.close();}
