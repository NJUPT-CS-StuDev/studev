import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {serveWorld} from './world-origin.mjs';

const out=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out);
const live=process.env.WORLD_NEXT_LIVE==='1';
const local=live ? null : await serveWorld(process.env.WORLD_NEXT_DIST??'dist','edgeone.json');
const origin=live ? 'https://studev.cn' : local.origin;
const backend=process.env.WORLD_NEXT_BACKEND??'webgl2';
const args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if(backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args});
const expected=process.env.WORLD_NEXT_EXPECTED_MANIFEST;
assert.ok(expected,'set WORLD_NEXT_EXPECTED_MANIFEST to the signed manifest digest');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
await mkdir(out,{recursive:true});
try {
  const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1});
  const errors=[], received=new Map();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('World preview')) errors.push(m.text());});
  page.on('response',async response=>{
    if(response.status()===200 && new URL(response.url()).origin===origin) {
      received.set(new URL(response.url()).pathname,response);
    }
  });
  // Deliberately no request interception, even for the online run.
  const url=origin+'/world/next/?camera=south-gate-photo&backend='+backend;
  assert.equal((await page.goto(url,{waitUntil:'domcontentloaded'})).status(),200);
  const root=page.locator('[data-world-next][data-backend='+backend+'][data-fixed-camera=south-gate-photo]');
  await root.waitFor({timeout:60000});
  const start=Date.now();
  const prefix='/world/next/assets/';
  const manifestRaw=await received.get(prefix+'manifest.json').body();
  const manifestSha256=sha(manifestRaw);
  assert.equal(manifestSha256,expected);
  const manifest=JSON.parse(manifestRaw);
  while(!manifest.models.every(ref=>received.has(prefix+ref.file))) {
    assert.ok(Date.now()-start<90000,'not all six authored models returned');
    await page.waitForTimeout(150);
  }
  for(const ref of manifest.models) assert.equal(sha(await received.get(prefix+ref.file).body()),ref.sha256);
  await page.waitForFunction(()=>{
    const root=document.querySelector('[data-world-next]');
    return JSON.parse(root.dataset.trees??'null')?.trees>0 &&
      JSON.parse(root.dataset.blocks??'null')?.pending===0;
  },{},{timeout:90000});
  const render=await root.locator('canvas').screenshot({path:join(out,'south-gate.png')});
  const reference=process.env.WORLD_NEXT_REFERENCE_GROUND_TRUTH;
  if(reference) {
    // Input is the already-used photo crop at the exact 960x540 eye. Do not
    // publish this file to the public product tree.
    const metadata=await sharp(reference).metadata();
    assert.deepEqual([metadata.width,metadata.height],[960,540]);
    await sharp({create:{width:1920,height:540,channels:3,background:'#ffffff'}})
      .composite([{input:reference,left:0,top:0},{input:render,left:960,top:0}])
      .png().toFile(join(out,'reference-left-comparison.png'));
  }
  const treeStats=JSON.parse(await root.getAttribute('data-trees'));
  assert.ok(!received.has(prefix+'overview/campus.json'),'walking/photo view must not request the atlas');
  assert.deepEqual(errors,[]);
  const receipt={url,live,manifestSha256,backend,models:manifest.models.length,treeStats,
    terrainBlocks:manifest.chunks.filter(ref=>ref.kind==='terrain'&&received.has(prefix+ref.file)).length,
    skeletonBlocks:manifest.chunks.filter(ref=>ref.kind==='skeleton'&&received.has(prefix+ref.file)).length,
    renderSha256:sha(render)};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
} finally {
  await browser.close();
  await local?.close();
}
