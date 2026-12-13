'use strict';
// Evaluates exactly the JavaScript shipped by both shells. It does not run native lifecycle code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const repo = path.resolve(__dirname,'../../..');
const source = f => fs.readFileSync(path.join(repo,f),'utf8');
const android = source('android/app/src/main/java/top/hicancan/studev/app/WorldGame.kt')
  .match(/val nextProbe = """([\s\S]*?)"""/)[1].trim();
const windows = source('windows/StuDev/World/WorldGameScreen.cs')
  .match(/string NextWorldProbe = """([\s\S]*?)"""/)[1].split('\n').map(s=>s.replace(/^ {8}/,'')).join('\n').trim();

async function run() {
  assert.equal(android,windows,'the two native predicates diverged');
  const base = new URL(process.argv[2]);
  const target = new URL('/world/next/?embed=app&backend=webgl2',base);
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try {
    const context=await browser.newContext({viewport:{width:960,height:600}});
    await context.route('**/*',r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());
    const page=await context.newPage();
    const probe=()=>page.evaluate(android);
    const fixture=process.env.WORLD_RECOVERY_MODE_FILE;
    const setMode=mode=>fs.writeFileSync(fixture,mode+'\n');
    let blockManifest=true, held;
    if (fixture) setMode('hold');
    else await page.route('**/assets/manifest.json', async route => {
      if (!blockManifest) return route.continue();
      // Don't finish the resource until the probe has seen the loading document.
      await new Promise(resolve=>{held=resolve;});
      return route.fulfill({status:503,body:'unavailable'});
    });
    const manifestRequest=fixture && page.waitForRequest('**/assets/manifest.json');
    const html=await page.goto(target.href,{waitUntil:'domcontentloaded'});
    assert.equal(html.status(),200);
    assert.equal(await probe(),'loading');
    assert.equal(await page.locator('[data-status]').isVisible(),true);
    assert.equal(await page.locator('[data-world-next]').getAttribute('data-eye'),null);
    const requested=await page.evaluate(()=>document.querySelector('canvas')!==null);
    assert.equal(requested,true);
    if (fixture) {
      await manifestRequest;
      setMode('fail');
      const failed=page.waitForResponse('**/assets/manifest.json');
      await page.reload({waitUntil:'domcontentloaded'});
      assert.equal((await failed).status(),503);
    } else {
      // The asset can first be requested after DOMContentLoaded.
      for(let i=0;i<100 && !held;i++) await new Promise(resolve=>setTimeout(resolve,50));
      assert.ok(held,'no intercepted scene request');
      held();
    }
    await page.waitForFunction(()=>{const w=document.querySelector('[data-world-next]');
      return w.querySelector('[data-status]').textContent===w.dataset.failure;});
    assert.equal(await probe(),'failed');

    blockManifest=false;
    if (fixture) setMode('ok');
    assert.equal((await page.reload({waitUntil:'domcontentloaded'})).status(),200);
    await page.waitForFunction(()=>!!document.querySelector('[data-world-next]')?.dataset.eye);
    assert.equal(await probe(),'ready');
    const start=await page.locator('[data-world-next]').getAttribute('data-eye');
    await page.locator('canvas').focus();
    await page.keyboard.down('w');
    await page.waitForFunction(raw=>{const [x,,z]=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
      const [a,,b]=raw.split(',').map(Number);return Math.hypot(x-a,z-b)>=.05;},start);
    await page.keyboard.up('w');

    // Isolated DOM tests check a malformed pose and a failed renderer with a stale previous eye.
    await page.route('**/preview-probe-fixture',r=>r.fulfill({contentType:'text/html',body:`
      <section data-world-next data-failure="failed fixture">
        <canvas></canvas><p data-status hidden></p>
      </section>`}));
    await page.goto(new URL('/preview-probe-fixture',base).href);
    await page.locator('[data-world-next]').evaluate(w=>{w.dataset.eye='0, ,2';});
    assert.equal(await probe(),'loading');
    await page.locator('[data-world-next]').evaluate(w=>{
      w.dataset.eye='0,1,2';
      const status=w.querySelector('[data-status]');
      status.textContent=w.dataset.failure;status.hidden=false;
    });
    assert.equal(await probe(),'failed');
    await context.close();
    console.log('Both native probes: equal scripts, 200 HTML with blocked manifest stays loading; 503 fails; reload enables real motion; invalid/stale poses rejected.');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
