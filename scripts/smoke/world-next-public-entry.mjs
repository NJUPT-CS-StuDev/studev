import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from './world-origin.mjs';

const dist=process.env.WORLD_NEXT_DIST??'dist', out=process.env.WORLD_NEXT_EVIDENCE;
assert.ok(out,'set WORLD_NEXT_EVIDENCE');
const bytes=await readFile(join(dist,'world/next/assets/manifest.json'));
const manifest=JSON.parse(bytes);
const source={place:'仙林/南门',note:'fixture-private-event-9b37a1',ll:'12.345678,34.567891'};

// Test-only projection of a native-local synthetic event. The real WebView
// sender and public business receiver are out of scope. No private value
// is passed into Chromium, even for the detector's positive controls.
function previewURL(origin, {place}) {
  assert.equal(place,'仙林/南门','only the known public pilot start is admitted');
  const url=new URL('/world/next/',origin);
  url.search=new URLSearchParams({embed:'app',backend:'webgl2',start:'south-gate',place}).toString();
  return url.href;
}
function containsFixture(value) {
  let s=String(value);
  for (let i=0;i<3;i++) {
    if ([source.note,'12.345678','34.567891'].some(marker=>s.includes(marker))) return true;
    try { s=decodeURIComponent(s); } catch { break; }
  }
  return false;
}
assert.ok(containsFixture(JSON.stringify(source)));
assert.ok(containsFixture('ll=12.345678%252C34.567891'));
assert.ok(containsFixture(encodeURIComponent(source.note)));
await mkdir(out,{recursive:true});
const site=await serveWorld(dist,'edgeone.json');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage({viewport:{width:640,height:400},serviceWorkers:'block'});
  const audited=[], failures=[], diagnostics=[];
  await page.route('**/*',r=>r.request().url().startsWith(site.origin+'/')?r.continue():r.abort());
  page.on('request',request=>{
    audited.push(Promise.all([
      request.url(),request.allHeaders(),request.postData(),
    ]).then(fields=>({
      kind:request.resourceType(), sameOrigin:new URL(fields[0]).origin===site.origin,
      leaked:containsFixture(JSON.stringify(fields)),
    })));
  });
  page.on('pageerror',e=>failures.push(e.message));
  page.on('console',m=>diagnostics.push(m.text()));
  const target=previewURL(site.origin,source);
  const response=await page.goto(target,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200);
  assert.equal(new URL(response.url()).searchParams.get('place'),source.place);
  assert.equal(new URL(response.url()).hash,'');
  await page.locator('[data-backend=webgl2]').waitFor({timeout:60000});
  const root=page.locator('[data-world-next]');
  const eye=async()=> (await root.getAttribute('data-eye')).split(',').map(Number);
  const initial=await eye(), spawn=manifest.preview_starts['south-gate'].position;
  assert.ok(Math.hypot(initial[0]-spawn[0],initial[2]-spawn[2])<.001);
  await page.locator('[data-mode=overview]').click();
  await page.locator('[data-mode=walk]').click();
  await root.locator('canvas').focus();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(initial=>{
      const [x,,z]=document.querySelector('[data-world-next]').dataset.eye.split(',').map(Number);
      return Math.hypot(x-initial[0],z-initial[2])>.35;
    },initial,{timeout:20000});
  } finally { await page.keyboard.up('w'); }
  const end=await eye();
  const visible=await page.evaluate(async()=>({
    url:location.href,documentReferrer:document.referrer,
    text:document.body.innerText,
    local:{...localStorage},session:{...sessionStorage},cookies:document.cookie,
    databaseNames:typeof indexedDB.databases==='function' ? (await indexedDB.databases()).map(d=>d.name) : [],
    cacheNames:typeof caches==='object' ? await caches.keys() : [],
  }));
  const requests=await Promise.all(audited);
  assert.ok(requests.some(r=>r.kind==='document'&&r.sameOrigin));
  assert.equal(requests.filter(r=>r.kind==='document').length,1);
  assert.equal(requests.filter(r=>r.leaked).length,0);
  assert.ok(!containsFixture(JSON.stringify({visible,diagnostics,failures})));
  assert.deepEqual(failures,[]);
  const image=await root.locator('canvas').screenshot({path:join(out,'south-gate.png')});
  const receipt={
    scenario:'local test-only public projection to the existing named start',
    manifestSha256:createHash('sha256').update(bytes).digest('hex'),publicDestination:source.place,
    browserDocuments:1,requestsChecked:requests.length,
    blockedExternalRequests:requests.filter(r=>!r.sameOrigin).length,
    markerMatches:0, initial,walkedM:Math.hypot(end[0]-initial[0],end[2]-initial[2]),
    screenshotSha256:createHash('sha256').update(image).digest('hex'),
    notTested:['native sender','business intent receiver','private content in a real WebView or production','IndexedDB/Cache entry contents'],
  };
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
} finally {
  await browser.close();
  await site.close();
}
