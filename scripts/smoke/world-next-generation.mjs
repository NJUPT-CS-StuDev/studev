// Extension of native-m2-cutover/check-preview-generation.cjs (84171e8).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const dist=process.env.WORLD_NEXT_DIST??'dist';
const evidence=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(evidence);
await mkdir(evidence,{recursive:true});
const base='/world/next/assets/', manifestPath=base+'manifest.json', block='blocks/3_6.json';
const get=path=>readFile(join(dist,path));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const a=await get(base+block), b=Buffer.concat([a,Buffer.from('\n')]);
const oldManifest=await get(manifestPath), nextManifest=JSON.parse(oldManifest);
assert.equal(nextManifest.ground_source,'40b97ec6d68538f3152b9eef818d354e82c1c848');
const entry=nextManifest.chunks.find(ref=>ref.file===block);
assert.equal(entry.sha256,hash(a));
Object.assign(entry,{sha256:hash(b),bytes:b.length});
const site=await serveWorld(dist,'edgeone.json');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const source=site.origin+'/world/next/?backend=webgl2&camera=W1';
const narrow=process.env.WORLD_NEXT_PHONE==='1';
const log=[];
try {
  // The replacement keeps the same path; no asset is ever rehashed on the client
  // or admitted before the receipt from the loaded manifest agrees.
  for (const variant of narrow ? ['replaced'] : ['replaced','removed','transient']) {
    let generation='A', firstTransient=true;
    const context=await browser.newContext({
      viewport:narrow?{width:411,height:740}:{width:480,height:300},
      hasTouch:narrow,isMobile:narrow,serviceWorkers:'block',
    });
    const requests=[], errors=[], blocked=[];
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if (url.origin!==site.origin && url.protocol!=='blob:') { blocked.push(url.href); return route.abort(); }
      if (url.pathname===manifestPath && generation==='B') {
        requests.push(['B','manifest',200]);
        return route.fulfill({json:nextManifest,headers:{'cache-control':'no-store'}});
      }
      if (url.pathname===manifestPath) requests.push(['A','manifest',200]);
      if (url.pathname!==base+block) return route.continue();
      if (generation==='B' && variant==='removed') {
        requests.push(['B','block',404]); return route.fulfill({status:404,body:''});
      }
      if (variant==='transient' && firstTransient) {
        firstTransient=false; requests.push(['A','block',503]); return route.fulfill({status:503,body:''});
      }
      requests.push([generation,'block',200]);
      return route.fulfill({body:generation==='B'?b:a,contentType:'application/json',headers:{'cache-control':'no-store'}});
    });
    const tab=async () => {
      const page=await context.newPage();
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(source);
      await page.locator('[data-backend=webgl2]').waitFor({timeout:60000});
      return page;
    };
    const page=await tab();
    assert.equal(requests.filter(r=>r[1]==='block').length,0);
    const show=page.locator('[data-preview-refresh]');
    assert.equal(await show.isVisible(),false);
    if (variant!=='transient') generation='B';
    await page.locator('[data-mode=overview]').click();
    if (variant==='transient') {
      await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks).failed===1);
      assert.equal(await show.isVisible(),false,'503 in flight is retryable');
      await page.waitForFunction(()=>document.querySelector('[data-world-next]').dataset.blocks.includes('"failed":0') &&
        JSON.parse(document.querySelector('[data-world-next]').dataset.blocks).loaded>2);
      assert.equal(await show.isVisible(),false);
      assert.deepEqual(requests.filter(r=>r[1]==='block').map(r=>r[2]),[503,200]);
    } else {
      await show.waitFor({timeout:60000});
      await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-world-next]').dataset.blocks).pending===0);
      const stale=JSON.parse(await page.locator('[data-world-next]').getAttribute('data-blocks'));
      assert.equal(stale.failed,1);
      assert.equal(stale.terminal,true);
      assert.equal(requests.filter(r=>r[1]==='block').length,variant==='replaced'?1:3);
      assert.match(await show.innerText(),/刷新/);
      const box=await show.boundingBox();
      const viewport=page.viewportSize();
      assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=viewport.width+.1 &&
        box.y+box.height<=viewport.height+.1, 'refresh prompt fits the viewport');
      if (narrow) {
        await page.locator('[data-mode=walk]').click();
        const pad=await page.locator('[data-directions]').boundingBox();
        assert.ok(pad && box.y+box.height<=pad.y, 'no overlap with touch movement controls');
      }
      await page.screenshot({path:join(evidence,variant+'-old.png')});
      // Camera controls must remain available while the older scene is shown.
      await page.locator('[data-mode=walk]').click();
      assert.equal(await page.locator('[data-world-next]').getAttribute('data-view-mode'),'walk');
      if (variant==='replaced') {
        const fresh=await tab();
        await fresh.locator('[data-mode=overview]').click();
        const recovered=p=>p.waitForFunction(n=>{
          const stats=JSON.parse(document.querySelector('[data-world-next]').dataset.blocks);
          return stats.loaded===n && !stats.pending && !stats.failed;
        },stale.loaded+1);
        await recovered(fresh);
        assert.equal(await fresh.locator('[data-preview-refresh]').isVisible(),false);
        await fresh.close();
        await Promise.all([page.waitForNavigation(),show.getByRole('button').click()]);
        await page.locator('[data-backend=webgl2]').waitFor();
        assert.equal(page.url(),source);
        await page.locator('[data-mode=overview]').click();
        await recovered(page);
        assert.equal(await show.isVisible(),false);
        await page.screenshot({path:join(evidence,variant+'-reloaded.png')});
      }
      log.push({variant,old:stale,notice:true,refreshButtonRecovered:variant==='replaced'});
    }
    assert.deepEqual(errors,[]);
    log.push({variant,requests,errors,blocked});
    await context.close();
  }
  await writeFile(join(evidence,'receipt.json'),JSON.stringify(log,null,2)+'\n');
  console.log(JSON.stringify(log));
} finally {
  await browser.close();
  await site.close();
}
