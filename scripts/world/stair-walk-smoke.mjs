import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-stair';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], headless:true });
try {
  const page = await browser.newPage({ viewport:{width:1100,height:920} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => r.request().url().startsWith(origin.origin+'/') ? r.continue() : r.abort());
  await page.goto(new URL('/world/next/?camera=walk-stair&backend=webgl2', origin).href);
  await page.addStyleTag({content:'.viewport { width:480px !important; height:270px !important; }'});
  const root = page.locator('[data-world-next]');
  const canvas = root.locator('canvas');
  await page.locator('[data-backend=webgl2]').waitFor({timeout:45000});
  await canvas.focus();
  const eye = async () => (await root.getAttribute('data-eye')).split(',').map(Number);
  const start = await eye();
  assert.ok(start[0] < 50.959 && start[0] > 47);
  await canvas.screenshot({path:join(out,'toe.png')});
  const path=[start];
  let headingMid = false;
  await page.keyboard.down('w');
  try {
    let unmoved=0;
    for(let n=0;n<260 && unmoved<12;n++){
      await page.waitForTimeout(250);
      const p=await eye(), prev=path.at(-1);
      unmoved = Math.hypot(...p.map((v,i)=>v-prev[i])) < .001 ? unmoved+1 : 0;
      path.push(p);
      if (!headingMid && p[0] >= 57.8) {
        headingMid = true;
        await canvas.screenshot({path:join(out,'middle.png')});
      }
      if (p[0] >= 65.08 && p[1]-start[1]>4.60) break;
    }
  } finally { await page.keyboard.up('w'); }
  const finish=await eye();
  const reached = finish[0] >= 65.08 && finish[1]-start[1]>4.60;
  await canvas.screenshot({path:join(out,reached?'platform.png':'stopped.png')});
  const receipt={start,finish,path,reached, errors};
  await writeFile(join(out,'walk.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({start,finish,travelM:finish[0]-start[0],climbM:finish[1]-start[1],reached,samples:path.length,errors}));
  assert.deepEqual(errors, []);
  assert.ok(reached, 'The production walking controller must reach the west stair platform');
} finally { await browser.close(); }
