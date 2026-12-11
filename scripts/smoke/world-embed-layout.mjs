// Reproduce only the reported collapsed web layout, not a native WebView measurement.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const executablePath = process.env.STUDEV_CHROMIUM_EXECUTABLE;
(async () => {
 const browser = await chromium.launch({executablePath, headless: true, timeout: 15000});
 try {
  const cx=await browser.newContext();
  await cx.addInitScript({path:fileURLToPath(new URL('../../design/world-embed/world-layout.js', import.meta.url))});
  await cx.route('https://world-layout.test/**', async route => {
   const u=new URL(route.request().url());
   const html=u.pathname.includes('runtime')?'<!doctype html><body>runtime</body>':`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<style>*{box-sizing:border-box}html,body{margin:0}html{scrollbar-gutter:stable}body{display:flex;flex-direction:column;padding-bottom:50px}body:has(>main.main-fill){height:50px;overflow:hidden}main.main-fill{flex:1;min-height:0;display:flex;flex-direction:column}
.site-header{height:50px;flex:none}.phone-tabs{position:fixed;bottom:0;height:50px}.world-game-pane{display:flex;flex:1;min-height:0;overflow:hidden;position:relative}.world-game{width:100%;height:100%;min-height:16rem}.world-game-tools{position:absolute;top:0;display:flex}iframe{border:0;width:100%;height:100%}</style>
<body><header class=site-header>site</header><main class=main-fill><div class=world-game-pane><section class=world-game><iframe src="/world/runtime/?embed=app"></iframe></section><div class=world-game-tools><nav class=world-modes>game/map</nav><details class=world-credit-disclosure><summary>credits</summary></details></div></div></main><nav class=phone-tabs>tabs</nav></body>`;
   await route.fulfill({status:200,contentType:'text/html',body:html});
  });
  const page=await cx.newPage();
  for (const size of [{width:411,height:740},{width:700,height:208}]) {
  await page.setViewportSize(size);
  const out={};
  for(const [k,p] of [['badFixture','/world/'],['app','/world/?embed=app'],['unrelated','/other/?embed=app']]){
    await page.goto('https://world-layout.test'+p,{waitUntil:'load'});
    out[k]=await page.evaluate(()=>{const h=s=>document.querySelector(s).getBoundingClientRect().height;const d=s=>getComputedStyle(document.querySelector(s)).display;
      return {viewport:innerHeight,body:h('body'),pane:h('.world-game-pane'),iframe:h('iframe'),header:d('.site-header'),tabs:d('.phone-tabs'),modes:d('.world-modes'),credits:d('details'),iframePatched:!!document.querySelector('iframe').contentDocument.getElementById('studev-native-world-layout')};});
  }
  const {app,badFixture,unrelated}=out;
  assert.equal(badFixture.pane,0);
  assert.deepEqual(badFixture,unrelated);
  assert.equal(app.body, size.height);
  assert.equal(app.pane, size.height);
  assert.equal(app.iframe, size.height);
  for(const k of ['header','tabs','modes']) assert.equal(app[k],'none');
  assert.notEqual(app.credits,'none');
  assert.equal(app.iframePatched,false);
  console.log(JSON.stringify({size,...out}));
  }
  await cx.close();
 } finally {await browser.close();}
})().catch(x=>{console.error(x);process.exitCode=1;});
