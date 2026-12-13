'use strict';
// Browser baseline only: frozen production build + frozen public M1/M2 baseline data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png',
  '.webp':'image/webp','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const id = {building:'仙林/教3',room:'仙林/教3-201',place:'仙林/南门'};
const cases = {
  floor:{query:{place:id.building,f:'2'},heading:/^教3 2 层$/},
  room:{query:{place:id.room,f:'1'},heading:/教3.*201/,floor:/教3 2 层/},
  place:{query:{place:id.place},heading:/南门/},
  route:{query:{from:id.place,nav:id.room},route:true},
  missingOrigin:{query:{from:'missing-fixture-id',nav:id.room},notice:'没有找到出发地。'}
};

async function run() {
  const [dist,publicRoot,releaseFile,out] = process.argv.slice(2).map(s=>path.resolve(s));
  if (!dist || !publicRoot || !releaseFile || !out)
    throw Error('Usage: node check-offline-map.cjs DIST PUBLIC_DATA RELEASE_JSON OUT');
  const releaseBytes=fs.readFileSync(releaseFile), release=JSON.parse(releaseBytes);
  const hashes={release:sha(releaseBytes),mapHtml:sha(fs.readFileSync(path.join(dist,'map/index.html'))),
    worker:sha(fs.readFileSync(path.join(dist,'sw.js')))};
  for (const resource of release.core) {
    assert.ok(resource.startsWith('/'), 'expected same-origin resource');
    fs.accessSync(path.join(publicRoot,decodeURIComponent(resource)));
  }
  let online=true, origin, disconnectedRequests=0;
  const mirrorMisses=new Set();
  const server=http.createServer((req,res)=>{
    if (!online) {disconnectedRequests++;req.socket.destroy();return;}
    try {
      let url=new URL(req.url,origin), relative=decodeURIComponent(url.pathname);
      assert.ok(relative.startsWith('/') && !relative.includes('..') && !relative.includes('\\'));
      if (relative.endsWith('/')) relative+='index.html';
      let body, ext=path.extname(relative);
      if (relative==='/campus-release-v5.json') body=releaseBytes;
      else {
        const root=/^\/(data|space|knowledge|search|texts)\/v5-/.test(relative)?publicRoot:dist;
        body=fs.readFileSync(path.join(root,relative));
        if (relative==='/sw.js' || (relative.startsWith('/_astro/product.') && ext==='.js'))
          body=Buffer.from(body.toString().replaceAll('https://data.studev.cn',origin));
      }
      res.writeHead(200,{'Content-Type':mime[ext]||'application/octet-stream','Content-Length':body.length,
        'Cache-Control':'no-store'});
      res.end(body);
    } catch {mirrorMisses.add(req.url.split('?')[0]);res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  const result={release:release.version,mapVersion:release.map_version,hashes,coreFiles:release.core.length};
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
    const context=await browser.newContext({viewport:{width:1280,height:820}});
    const warm=await context.newPage();
    await warm.goto(origin+'/',{waitUntil:'domcontentloaded'});
    async function check({query,heading,floor,route,notice},existing=null) {
      const item=existing || await context.newPage();
      const url=origin+'/map/?'+new URLSearchParams(query);
      try {
        const resp=await item.goto(url,{waitUntil:'domcontentloaded'});
        assert.equal(resp.status(),200);
        await item.locator('svg').first().waitFor({state:'attached',timeout:10000});
        if (route) await item.locator('.steps li').first().waitFor({timeout:25000});
        else if (notice) {
          await item.getByText(notice,{exact:true}).waitFor({timeout:10000});
          assert.equal(await item.locator('.steps li').count(),0);
        } else {
          const h=item.locator('.card-h.top h2');
          await h.filter({hasText:heading}).waitFor({timeout:25000});
          if (floor) await item.locator('.meta').filter({hasText:floor}).waitFor({timeout:25000});
        }
        return {heading:await item.locator('.card-h.top h2').first().textContent(),
          meta:await item.locator('.meta').first().textContent({timeout:1500}).catch(()=>null),
          steps:await item.locator('.steps li').count(),status:resp.status(),
          worker:resp.fromServiceWorker(),network:await item.evaluate(()=>navigator.onLine)};
      } finally {if(!existing) await item.close();}
    }
    function writeResult() {
      fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
      console.log(JSON.stringify(result));
    }
    async function diagnose(flag,offlineFlag=false) {
      const item=await context.newPage();
      const trace=[], errors=[];
      const relative=url=>{
        const ref=new URL(url);
        return ref.origin===origin?ref.pathname:null;
      };
      item.on('response',r=>{
        const local=relative(r.url());
        if(local) trace.push({path:local,status:r.status(),worker:r.fromServiceWorker(),
          type:r.request().resourceType()});
      });
      item.on('requestfailed',r=>{
        const local=relative(r.url());
        if(local) trace.push({path:local,failed:r.failure()?.errorText||'unknown',type:r.resourceType()});
      });
      item.on('pageerror',e=>errors.push(e.message.replaceAll(origin,'<loopback>')));
      if(offlineFlag) await item.addInitScript(()=>{
        Object.defineProperty(Navigator.prototype,'onLine',{get:()=>false, configurable:true});
      });
      let failure;
      try {await check(cases.floor,item);}
      catch(e) {failure=String(e).split('\n')[0].replaceAll(origin,'<loopback>');}
      const dom=await item.evaluate(async()=>{
        const data=await caches.match('/__studev_offline_ready__');
        return {online:navigator.onLine,controlled:Boolean(navigator.serviceWorker.controller),
          ready:Boolean(data),heading:document.querySelector('.card-h.top h2')?.textContent??null,
          mapCanvas:!!document.querySelector('.canvas canvas'),mapRoot:!!document.querySelector('.canvas'),
          failed:document.querySelector('.notice')?.textContent??null};
      }).catch(()=>null);
      await item.close();
      console.error(flag+': '+(failure?'not verified':'mapped floor'));
      const priority=r=>r.failed || r.status>=400 || /\/space\/|\/data\/|^\/map\//.test(r.path);
      return {flag,passed:!failure,failure,dom,errors,trace:trace.filter(priority)};
    }
    result.online={};
    const diagnostic=process.env.MAP_OFFLINE_DIAGNOSTIC==='1';
    for(const [name,c] of Object.entries(diagnostic?{}:cases)) {
      try {result.online[name]=await check(c);}
      catch(e) {result.online[name]={verified:false,reason:String(e).split('\n')[0]};}
    }
    if(process.env.MAP_ONLINE_ONLY==='1') return writeResult();
    await warm.evaluate(()=>navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}));
    const prewarmUntil=Date.now()+60000;
    for (;;) {
      const state=await warm.evaluate(async()=>{
        const names=await caches.keys();
        return {controller:navigator.serviceWorker.controller?.scriptURL,
          mapShell:await caches.match('/map/').then(Boolean),names,
          coreReady:await caches.match('/__studev_offline_ready__').then(Boolean)};
      });
      if (state.controller && state.mapShell && state.coreReady) {
        result.cache={...state,controller:new URL(state.controller).pathname};
        break;
      }
      if (Date.now()>=prewarmUntil) {
        result.prewarmBlocked={state,mirrorMisses:[...mirrorMisses].slice(0,12)};
        return writeResult();
      }
      await new Promise(resolve=>setTimeout(resolve,250));
    }

    online=false;
    server.closeAllConnections();
    if(diagnostic) {
      // The very first visit to the floor is after prewarm and after both disconnects.
      await context.setOffline(true);
      result.diagnostic=[await diagnose('chromium-offline-first-map',true)];
      await context.setOffline(false);
      result.diagnostic.push(await diagnose('origin-disconnected'),await diagnose('app-offline-flag',true));
      await context.setOffline(true);
      result.diagnostic.push(await diagnose('chromium-offline'));
      await context.setOffline(false);
      result.diagnostic.push(await diagnose('origin-disconnected-after-reset'));
      result.disconnectedOriginRequests=disconnectedRequests;
      result.servedOnlineWhileOffline=0;
      return writeResult();
    }
    result.originDisconnected={};
    for (const [name,c] of Object.entries(cases)) {
      try {
        const x=await check(c);
        assert.ok(x.worker,'not a service-worker offline response');
        result.originDisconnected[name]=x;
      } catch (e) {
        result.originDisconnected[name]={verified:false,reason:String(e).split('\n')[0]};
      }
    }
    try {result.fromExistingTab=await check(cases.floor,warm);}
    catch (e) {result.fromExistingTab={verified:false,reason:String(e).split('\n')[0]};}
    await context.setOffline(true);
    try {result.chromiumNetworkEmulation=await check(cases.floor);}
    catch (e) {result.chromiumNetworkEmulation={verified:false,reason:String(e).split('\n')[0]};}
    result.disconnectedOriginRequests=disconnectedRequests;
    result.servedOnlineWhileOffline=0;
    writeResult();
  } finally {
    if(browser) await browser.close();
    server.closeAllConnections();server.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
