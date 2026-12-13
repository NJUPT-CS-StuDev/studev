import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const out = process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out, 'Set WORLD_NEXT_EVIDENCE');
const dist = process.env.WORLD_NEXT_DIST ?? 'dist';
const backend = process.env.WORLD_NEXT_BACKEND ?? 'webgl2';
assert.ok(['webgl2', 'webgpu'].includes(backend));
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
if (backend === 'webgpu') args.push('--enable-unsafe-webgpu', '--use-vulkan=swiftshader', '--enable-features=Vulkan');
const cases = {
  W1: { query:'camera=W1', start:[210.702,506.875], steps:[['w',4500]] },
  P4: { query:'camera=P4', start:[58.575,320.846], steps:[['w',9000]] },
  'south-gate': { query:'start=south-gate', start:[48.5,828.5], steps:[['w',15000], ['d',7500]] },
};
await mkdir(out, { recursive:true });
const origin = await serveWorld(dist, 'edgeone.json');
const browser = await chromium.launch({ executablePath:process.env.CHROME_BIN, headless:true,args });
try {
  const selection = process.env.WORLD_NEXT_CASES?.split(',') ?? Object.keys(cases);
  for (const name of selection) {
    const test = cases[name];
    assert.ok(test);
    const page = await browser.newPage({ viewport:name === 'south-gate' ? { width:640,height:400 } : { width:960,height:600 }, serviceWorkers:'block' });
    try {
      const blocked = [], errors = [];
      await page.route('**/*', route => {
        const url = route.request().url();
        if (url.startsWith(origin.origin + '/')) return route.continue();
        blocked.push(url);
        return route.abort();
      });
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', msg => {
        if (msg.type() === 'error' && !blocked.includes(msg.location().url)) errors.push(msg.text());
      });
      const root = page.locator('[data-world-next]');
      const canvas = root.locator('canvas');
      const response = await page.goto(origin.origin + '/world/next/?backend=' + backend + '&' + test.query);
      assert.equal(response.status(), 200);
      assert.equal(response.headers()['cross-origin-opener-policy'], undefined);
      await page.locator('[data-backend="' + backend + '"]').waitFor({ timeout:60000 });
      await canvas.focus();
      const initial = (await root.getAttribute('data-eye')).split(',').map(Number);
      assert.ok(initial.every(Number.isFinite));
      assert.ok(Math.hypot(initial[0]-test.start[0], initial[2]-test.start[1]) < .05, 'selected wrong start');
      await page.evaluate(() => {
        const subject = document.querySelector('[data-world-next]');
        window.__walk = { frames:[], events:[], frame:0 };
        for (const type of ['keydown','keyup']) {
          window.addEventListener(type, event => window.__walk.events.push({
            type,key:event.key,trusted:event.isTrusted,t:performance.now(),
          }), true);
        }
        const sample = now => {
          const coord = subject.dataset.eye;
          if (coord) window.__walk.frames.push([now,...coord.split(',').map(Number)]);
          window.__walk.frame = requestAnimationFrame(sample);
        };
        window.__walk.frame = requestAnimationFrame(sample);
      });
      await canvas.screenshot({ path:join(out,name+'-start.png') });
      for (const [i,[key,ms]] of test.steps.entries()) {
        await page.keyboard.down(key);
        await page.waitForTimeout(ms);
        await page.keyboard.up(key);
        await canvas.screenshot({ path:join(out,name+'-step'+i+'.png') });
      }
      const trace = await page.evaluate(() => {
        cancelAnimationFrame(window.__walk.frame);
        const { frames,events } = window.__walk;
        return { frames,events,blocks:JSON.parse(document.querySelector('[data-world-next]').dataset.blocks) };
      });
      assert.equal(trace.events.length, test.steps.length * 2);
      assert.ok(trace.events.every(x => x.trusted));
      const end = trace.frames.at(-1).slice(1);
      const dist = Math.hypot(end[0]-initial[0],end[2]-initial[2]);
      assert.ok(dist > .3, 'trusted input did not move the controller');
      const receipt = { name,backend,initial,end,distanceM:dist,blocked,errors,...trace };
      await writeFile(join(out,name+'.json'), JSON.stringify(receipt,null,2)+'\n');
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({name,backend,initial,end,dist,blocks:trace.blocks}));
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  await origin.close();
}
