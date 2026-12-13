'use strict';
// Browser proof of the embedded page contract, not a native WebView or performance test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function run() {
  const [url, out] = process.argv.slice(2);
  if (!url || !out) throw Error('Usage: node check-page.cjs BASE_URL OUTPUT');
  const browser = await chromium.launch({
    executablePath:process.env.CHROME_BIN,
    args:['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  const results = {};
  try {
    for (const [id, width, height, touch] of [['desktop',1280,800,false],['android',800,360,true],['androidPortrait',360,800,true]]) {
      const context = await browser.newContext({viewport:{width,height}, isMobile:touch, hasTouch:touch});
      const page = await context.newPage();
      const origin = new URL(url).origin;
      await context.route('**/*', request=>new URL(request.request().url()).origin===origin
        ? request.continue() : request.abort());
      const target = new URL('/world/next/?embed=app&backend=webgl2',url);
      if (touch) target.searchParams.set('shell','android');
      const errors = [];
      page.on('pageerror', error=>errors.push(error.message));
      assert.equal((await page.goto(String(target))).status(), 200);
      const canvas = page.locator('canvas');
      const stick = page.locator('[data-world-stick]');
      const data = (key) => page.locator('[data-world-next]').getAttribute('data-'+key);
      const eye = () => data('eye').then(s=>s.split(',').map(Number));
      const distance = (a,b) => Math.hypot(a[0]-b[0],a[2]-b[2]);
      await page.waitForFunction(()=>!!document.querySelector('[data-world-next]')?.dataset.eye);
      assert.deepEqual(await canvas.boundingBox(),{x:0,y:0,width,height});
      assert.equal(await page.locator('.web-back').isVisible(),false);
      assert.equal(await stick.isVisible(),touch);
      assert.equal(await data('backend'),'webgl2');
      const toolbar = await page.locator('.toolbar').boundingBox();
      assert.ok(!touch || toolbar.x>=104);
      const start = await eye();
      const client = await context.newCDPSession(page);
      const moved = a => page.waitForFunction(s=>{
        const [x,,z]=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
        return Math.hypot(x-s[0],z-s[2])>=.12;
      },a);
      const touchEvent = (type,points) => client.send('Input.dispatchTouchEvent',{type,touchPoints:points});
      if (touch) {
        const {x,y,width:w,height:h}=await stick.boundingBox();
        const center={x:x+w/2,y:y+h/2,id:1};
        await touchEvent('touchStart',[center]);
        await page.waitForTimeout(220);
        assert.ok(distance(start,await eye())<.03,'center must not move');
        await touchEvent('touchMove',[{...center,y:center.y-h*.3}]);
        await moved(start);
        await touchEvent('touchCancel',[]);
        // Wait past one renderer tick and confirm cancellation stops new movement.
        await page.waitForTimeout(150);
        const stopped=await eye();
        await page.waitForTimeout(220);
        assert.ok(distance(stopped,await eye())<.025,'cancel must stop movement');
        assert.equal(await stick.evaluate(e=>e.style.getPropertyValue('--stick-x')),'');
      } else {
        await canvas.focus();
        await page.keyboard.down('w');
        await moved(start);
        await page.keyboard.up('w');
      }
      const displacement = distance(start,await eye());
      await page.locator('[data-mode=overview]').click();
      assert.equal(await data('view-mode'),'overview');
      assert.equal(await stick.isVisible(),false);
      await page.locator('[data-mode=walk]').click();
      assert.equal(await data('view-mode'),'walk');
      assert.equal(await stick.isVisible(),touch);
      assert.deepEqual(errors,[]);
      if (process.env.SCREENSHOTS === '1') await page.screenshot({path:path.join(out,id+'.png'),timeout:12000});
      results[id]={width,height,touch,displacement,toolbarX:toolbar.x,overviewRoundTrip:true,errors};
      console.log(id,JSON.stringify(results[id]));
      await context.close();
    }
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(new URL('/world/next/?backend=webgl2',url).href);
    assert.equal(await page.locator('.web-back').getAttribute('href'),'/world/');
    assert.equal(await page.locator('.web-back').isVisible(),true);
    await context.close();
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2)+'\n');
    console.log(JSON.stringify(results));
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
