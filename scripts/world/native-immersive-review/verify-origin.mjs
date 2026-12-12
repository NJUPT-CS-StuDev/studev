import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [source,base,head,out] = process.argv.slice(2).map(p=>resolve(p));
assert.ok(out);
const { serveWorld } = await import(pathToFileURL(join(source,'scripts/smoke/world-origin.mjs')));
const { chromium } = await import(pathToFileURL(join(source,'node_modules/playwright-core/index.mjs')));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function list(dir,root=dir) {
  const rows = [];
  for (const e of await readdir(dir,{withFileTypes:true})) {
    const full = join(dir,e.name);
    if (e.isDirectory()) rows.push(...await list(full,root));
    else {
      assert.ok(e.isFile());
      rows.push([full.slice(root.length + 1),sha(await readFile(full))]);
    }
  }
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
}
const newPrefix = 'world/next/assets';
const assets = await list(join(base,newPrefix));
assert.deepEqual(assets,await list(join(head,newPrefix)));
assert.equal(assets.find(x=>x[0]==='manifest.json')[1],'f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1');
const oldAssets = await list(join(base,'world/assets'));
assert.deepEqual(oldAssets,await list(join(head,'world/assets')));
assert.deepEqual(await readFile(join(base,'world/release.json')),await readFile(join(head,'world/release.json')));
async function legacy(dist) {
  const html = await readFile(join(dist,'world/runtime/index.html'),'utf8');
  const strings = html.match(/\/_astro\/(strings\.[\w-]+\.js)/)?.[1];
  const runtime = html.match(/\/_astro\/(runtime\.astro_astro_type_script_index_0_lang\.[\w-]+\.js)/)?.[1];
  assert.ok(strings && runtime);
  return {
    html:html.replaceAll(strings,'STRINGS.js').replaceAll(runtime,'RUNTIME.js'),
    runtime:(await readFile(join(dist,'_astro',runtime),'utf8')).replaceAll(strings,'STRINGS.js'),
    strings:await readFile(join(dist,'_astro',strings),'utf8'),
  };
}
const [oldBase,oldHead] = await Promise.all([legacy(base),legacy(head)]);
assert.equal(oldBase.html,oldHead.html);
assert.equal(oldBase.runtime,oldHead.runtime);
assert.ok(oldHead.strings.includes('help:`操作说明`,'));
assert.equal(oldBase.strings,oldHead.strings.replace('help:`操作说明`,',''));
const policies = {
  'cross-origin-opener-policy':'same-origin',
  'cross-origin-embedder-policy':'require-corp',
  'document-isolation-policy':'isolate-and-require-corp',
};
async function outsideNav(dir,root=dir) {
  let count = 0;
  for (const e of await readdir(dir,{withFileTypes:true})) {
    const path = join(dir,e.name);
    if (path === join(root,'world/next')) continue;
    if (e.isDirectory()) count += await outsideNav(path,root);
    else if (/\.(html|xml)$/u.test(e.name)) {
      const data = await readFile(path,'utf8');
      // In production the new page is direct-URL only; ordinary relative
      // links and alternate public origins must not expose it accidentally.
      const route = new URL(path.slice(root.length + 1),'http://127.0.0.1/');
      for (const [,url] of data.matchAll(/(?:\bhref\s*=\s*["']([^"']*)["']|<loc>[^<]*<\/loc>)/giu)) {
        if (!url) continue;
        const target = new URL(url,route);
        assert.ok(!/^\/world\/next(?:\/|$)/.test(target.pathname),`${path}: ${url}`);
      }
      assert.doesNotMatch(data,/<loc>[^<]*\/world\/next(?:\/|<)/u,path);
      count++;
    }
  }
  return count;
}
const data = {manifest:assets.find(x=>x[0]==='manifest.json')[1],sceneFiles:assets.length,
  legacyEngineFiles:oldAssets.length,oldReleaseUnchanged:true,onlyLegacyBundleChange:"shared help copy and resulting hashes",origins:[],links:[]};
const browser = process.env.WORLD_REVIEW_HEADERS_ONLY === "1" ? null : await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  for (const [label,dist] of [['base',base],['head',head]]) {
    const origin = await serveWorld(dist,join(dist,'edgeone.json'));
    try {
      const routes = [];
      for (const path of ['/world/','/world/?embed=app','/world/runtime/','/world/release.json',
        '/world/next/','/world/next/?embed=app','/world/next/probe/']) {
        const res = await fetch(origin.origin+path);
        const [pathname] = path.split('?');
        const next = pathname.startsWith('/world/next/');
        assert.equal(res.status,200);
        const actual = {};
        for (const [key,value] of Object.entries(policies)) {
          actual[key] = res.headers.get(key);
          assert.equal(actual[key],next?null:value);
        }
        if (next) assert.match(await res.text(),/<meta name="robots" content="noindex">/);
        else await res.arrayBuffer();
        routes.push({path,policies:actual});
      }
      data.origins.push({label,routes,htmlXmlScanned:await outsideNav(dist)});
      for (const mobile of browser ? [false,true] : []) {
        const context = await browser.newContext({
          viewport:mobile?{width:411,height:740}:{width:1440,height:900},hasTouch:mobile,isMobile:mobile,
          deviceScaleFactor:mobile?2:1,serviceWorkers:'block',
        });
        try {
          const page = await context.newPage();
          await page.route('**/*', x=>new URL(x.request().url()).origin===origin.origin?x.continue():x.abort());
          const errors = [];
          page.on('pageerror',e=>errors.push(e.message));
          await page.goto(origin.origin+'/world/next/?backend=webgl2'+(mobile?'&embed=app':''),{waitUntil:'domcontentloaded'});
          await page.locator('[data-world-next][data-backend=webgl2]').waitFor({timeout:45000});
          const marker = () => page.evaluate(()=>document.documentElement.hasAttribute('data-world-next-fill'));
          assert.equal(await marker(),label==='head');
          assert.equal(await page.evaluate(()=>crossOriginIsolated),false);
          const hit = el => mobile ? el.tap() : el.click();
          const overview = page.locator('[data-world-next] [data-mode=overview]');
          const walk = page.locator('[data-world-next] [data-mode=walk]');
          await hit(overview);
          assert.equal(await overview.getAttribute('aria-pressed'),'true');
          await hit(walk);
          assert.equal(await walk.getAttribute('aria-pressed'),'true');
          const anchor = page.locator('[data-world-next] a[href="/world/"]');
          assert.equal(await anchor.count(),1);
          await Promise.all([page.waitForURL('**/world/',{waitUntil:'domcontentloaded'}),hit(anchor)]);
          assert.equal(await marker(),false);
          assert.equal(await page.evaluate(()=>crossOriginIsolated),true);
          assert.equal(await page.locator('[data-world-next]').count(),0);
          await page.goBack({waitUntil:'domcontentloaded'});
          await page.locator('[data-world-next][data-backend=webgl2]').waitFor({timeout:45000});
          assert.equal(await marker(),label==='head');
          assert.equal(await page.evaluate(()=>crossOriginIsolated),false);
          const box = await page.locator('[data-world-next] canvas').boundingBox();
          if (label==='head') assert.deepEqual(box,mobile
            ? {x:0,y:0,width:411,height:740} : {x:0,y:0,width:1440,height:900});
          assert.deepEqual(errors,[]);
          data.links.push({label,mobile,canvasAfterBack:box});
        } finally { await context.close(); }
      }
    } finally { await origin.close(); }
  }
  await writeFile(out,JSON.stringify(data,null,2)+'\n');
} finally { await browser?.close(); }
