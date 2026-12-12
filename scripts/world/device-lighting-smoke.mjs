import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-device-lighting';
const backend = process.env.WORLD_NEXT_BACKEND ?? 'webgl2';
assert.ok(['webgpu','webgl2'].includes(backend));
const manifestSha = 'd26465782547a9862c30a02d4bd8611c9631928a58fba2739ec07afa35bdf66d';
const base = '/world/next/assets/';
const files = ['manifest.json','ground.json','lighting-actors.json','library-sw.glb','basis/basis_transcoder.js','basis/basis_transcoder.wasm'];
const args = ['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
if (backend === 'webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,args});
await mkdir(out,{recursive:true});
try {
  const open = async (name, camera, flags) => {
    const page = await browser.newPage({viewport:{width:1100,height:920},serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const manifestResponse = page.waitForResponse(res => new URL(res.url()).pathname === base+'manifest.json');
    const url = new URL('/world/next/',origin);
    url.search = new URLSearchParams({camera,backend,...flags}).toString();
    await page.goto(url.href);
    await page.addStyleTag({content:'.viewport { width:480px !important; height:270px !important; }'});
    const res = await manifestResponse;
    assert.ok(res.ok());
    const manifest = await res.body();
    assert.equal(createHash('sha256').update(manifest).digest('hex'),manifestSha,'Frozen scene mismatch');
    assert.ok(Object.hasOwn(JSON.parse(manifest).cameras,camera),'Missing QA camera: '+camera);
    const root = page.locator('[data-world-next]');
    await root.and(page.locator('[data-backend="'+backend+'"]')).waitFor({timeout:45000});
    const canvas = root.locator('canvas');
    await page.waitForFunction(() => document.querySelector('[data-world-next] canvas').width === 480);
    const readCheck = async () => JSON.parse(await root.getAttribute('data-light-check') ?? 'null');
    const report = async () => {
      const data = await page.evaluate(({base,files}) => {
        const root = document.querySelector('[data-world-next]');
        const canvas = root.querySelector('canvas');
        const timings = [...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')]
          .filter(entry => new URL(entry.name).origin === location.origin && entry.responseEnd > 0);
        const required = files.map(file => timings.filter(entry => new URL(entry.name).pathname === base+file)
          .map(e => ({end:e.responseEnd, encoded:e.encodedBodySize, decoded:e.decodedBodySize, transfer:e.transferSize})));
        const marks = Object.fromEntries(performance.getEntriesByType('mark').filter(e => e.name.startsWith('world-next:'))
          .map(e => [e.name.replace('world-next:',''),{at:e.startTime,detail:e.detail}]));
        const near = marks['initial-spawn-models-submitted']?.at;
        const motion = marks['first-motion-submitted']?.at;
        // Count only completed same-origin responses, including HTML; an unfinished
        // response contributes zero here, not an inferred partial byte count.
        const tally = at => at === undefined ? null : timings.filter(e => e.responseEnd <= at)
          .reduce((a,e) => ({bodies:a.bodies+1, encoded:a.encoded+e.encodedBodySize, decoded:a.decoded+e.decodedBodySize}),{bodies:0,encoded:0,decoded:0});
        return {marks,required,near:tally(near),motion:tally(motion),backend:root.dataset.backend,
          buffer:[canvas.width,canvas.height],view:[canvas.clientWidth,canvas.clientHeight],dpr:devicePixelRatio,ua:navigator.userAgent};
      },{base,files});
      if (Object.keys(data.marks).length) {
        assert.deepEqual(data.marks['initial-spawn-models-submitted'].detail,['library-sw.glb']);
        assert.ok(data.required.every(([e,...more]) => e?.transfer > 0 && e.encoded > 0 && !more.length &&
          e.end <= data.marks['initial-spawn-models-submitted'].at),'Expected six completed uncached initial bodies');
      }
      assert.deepEqual(errors,[]);
      await writeFile(join(out,name+'.json'),JSON.stringify({...data, check:await readCheck(),files,manifestSha},null,2)+'\n');
      return data;
    };
    return {page,root,canvas,readCheck,report};
  };
  const regular = await open('ordinary','walk-stair',{});
  assert.equal(await regular.readCheck(),null);
  const before = await regular.canvas.screenshot({path:join(out,'ordinary.png')});
  const ordinary = await sharp(before).removeAlpha().raw().toBuffer();
  await regular.report();
  await regular.page.close();
  const walk = await open('walk','walk-stair',{'light-check':'walk','shadow-check':'on','ao-check':'on'});
  assert.deepEqual((({kind,shadows,contactAo})=>({kind,shadows,contactAo}))(await walk.readCheck()),
    {kind:'walk',shadows:true,contactAo:true});
  const enabled = await sharp(await walk.canvas.screenshot({path:join(out,'walk-start.png')})).removeAlpha().raw().toBuffer();
  assert.equal(enabled.length,ordinary.length);
  let changed = 0;
  for (let i=0;i<enabled.length;i+=3) if (Math.max(...[0,1,2].map(c=>Math.abs(enabled[i+c]-ordinary[i+c]))) > 8) changed++;
  const changedFraction = changed/(enabled.length/3);
  // Match the same composition despite subpixel rest-height and temporal AO.
  assert.ok(changedFraction <= .01, 'An unchanged lighting profile shifted the frame: '+changedFraction);
  await walk.canvas.focus();
  const start = (await walk.root.getAttribute('data-eye')).split(',').map(Number);
  await walk.page.keyboard.down('w');
  try {
    await walk.page.waitForFunction(y => {
      const eye = document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
      return eye[0] >= 65.08 && eye[1]-y > 4.60;
    },start[1],{timeout:150000,polling:250});
  } finally { await walk.page.keyboard.up('w'); }
  const finish = (await walk.root.getAttribute('data-eye')).split(',').map(Number);
  assert.deepEqual((await walk.report()).marks['first-motion-submitted'].detail.length,3);
  const after = await walk.canvas.screenshot({path:join(out,'walk-platform.png')});
  assert.ok(!after.equals(before),'Walking should also move the rendered view');
  await walk.page.close();
  for (const camera of ['west-profile','P4']) for (const [shadows,contactAo] of [[false,false],[true,false],[true,true],[false,true]]) {
    const flags = {'shadow-check':shadows?'on':'off','ao-check':contactAo?'on':'off'};
    const fixed = await open(camera+'-'+flags['shadow-check']+'-'+flags['ao-check'],camera,flags);
    assert.deepEqual((({kind,shadows,contactAo})=>({kind,shadows,contactAo}))(await fixed.readCheck()),{kind:'fixed',shadows,contactAo});
    const data = await fixed.report();
    assert.equal(data.marks['first-motion-submitted'],undefined);
    await fixed.page.close();
  }
  console.log(JSON.stringify({backend,changedFraction,start,finish,fixedBoots:8}));
} finally { await browser.close(); }
