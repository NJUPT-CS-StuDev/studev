// Test the next immutable map through normal browser consumers; only its static transport is served locally.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveSnapshot } from './map-production.mjs';

const root = resolve(import.meta.dirname, '../..');
const origin = process.env.STUDEV_WEB_URL || 'http://127.0.0.1:4324';
const output = process.env.STUDEV_ROUTES_SMOKE_DIR || 'D:/Temp/codex/studev-design-lrmcp/routes-web';
const release = JSON.parse(await readFile(join(root, '.data/campus-release.json'), 'utf8'));
const site = await serveSnapshot(root, release.version);
const product = JSON.parse(await readFile(join(root, 'product.json'), 'utf8'));
const dataOrigin = new URL(product.campusOrigin).origin;
const mapUrl = (from, to, mode) => new URL('/map/?'+new URLSearchParams({from,nav:to,...(mode==='bike'?{mode}: {})}),origin).href;
async function settledMap(page, id) {
  await page.waitForFunction(()=>document.querySelectorAll('.labels .lb').length>0);
  await page.evaluate(async id=>{
    let previous='',stable=0;
    for(let frame=0;frame<180;frame++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const label=document.querySelector(`.labels .lb[data-id="${id}"]`),box=label?.getBoundingClientRect();
      const state=box?`${box.x.toFixed(2)}:${box.y.toFixed(2)}:${box.width.toFixed(2)}`:'';
      stable=state===previous?stable+1:0;previous=state;
      if(stable>=8)return;
    }
  },id);
}
await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'msedge',headless:true}), results=[];
try {
  for(const [name,viewport] of [['phone',{width:390,height:844}],['desktop',{width:1440,height:1000}]]) {
    const context=await browser.newContext({viewport,colorScheme:'dark',serviceWorkers:'block'});
    await context.addInitScript(()=>localStorage.setItem('studev_ball_hinted','1'));
    await context.route(dataOrigin + '/**',site.route);
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    let graphs=0, routerModules=0;
    page.on('request',request=>{
      const path=new URL(request.url()).pathname;
      if(path.endsWith('/network.json'))graphs++;
      if(/wayfind.*\.wasm$/i.test(path))routerModules++;
    });
    await page.goto(new URL('/map/',origin).href);
    await page.locator('.labels .lb:visible').first().waitFor();
    assert.equal(graphs,0,'The base map does not load the outside routing network');
    assert.equal(routerModules,0,'The base map does not initialize the route engine');
    const still = async (from, to, expected, mode) => {
      const previous = [graphs,routerModules];
      await page.goto(mapUrl(from,to,mode));
      await page.locator('.mbody h2').filter({hasText:expected}).waitFor();
      assert.deepEqual([graphs,routerModules],previous,'No route means no graph or engine load');
      assert.equal(await page.locator('.from input[name=origin]').inputValue(),from);
      assert.equal(await page.locator('.steps').count(),0);
      assert.doesNotMatch(await page.locator('.mbody').innerText(),/\d+\s*分钟|\d+\s*米/);
      results.push(`${name}: ${from} to ${to} (${mode ?? 'walk'}) without invented travel`);
    };
    await still('仙林/图书馆-201','仙林/图书馆-202','同在图书馆');
    await still('仙林/教1-101','仙林/教1-101','起点和终点相同');
    await still('仙林/教1/2','仙林/教1-201','同在教1');
    await still('仙林/教1-101','仙林/教1-201','同在教1','bike');
    const previousPlan = page.url();
    await page.getByRole('button',{name:'查看楼层',exact:true}).click();
    await page.locator('.mbody h2').filter({hasText:'教1-201'}).waitFor();
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams),{place:'仙林/教1-201',f:'2'},'A place must not inherit route parameters');
    assert.equal(await page.locator('.from,.steps').count(),0);
    await page.goBack();
    await page.locator('.mbody h2').filter({hasText:'同在教1'}).waitFor();
    assert.equal(page.url(),previousPlan,'Back restores the previous plan and both explicit endpoints');
    assert.deepEqual([graphs,routerModules],[0,0]);
    results.push(name+': place and floor replace the plan, Back restores its mode and origin');
    const walk = page.getByRole('radio',{name:'步行',exact:true});
    await walk.click();
    await page.locator('.steps li').last().filter({hasText:'到达房间教1-201'}).waitFor();
    assert.equal(graphs,1);
    assert.equal(routerModules,1);
    await page.getByRole('radio',{name:'骑行',exact:true}).click();
    await page.locator('.mbody h2').filter({hasText:'同在教1'}).waitFor();
    assert.equal(await page.locator('.steps').count(),0,'Switching back clears old instructions');
    for(const [from,to,floor] of [['仙林/教1-102','仙林/教1-101','1'],['仙林/教1-101','仙林/教1-201','2']]) {
      const room = to.split('/')[1];
      await page.goto(mapUrl(from,to));
      await page.locator('.steps li').last().filter({hasText:'到达房间'+room}).waitFor();
      assert.equal(await page.locator('.from input[name=origin]').inputValue(),from);
      assert.match(await page.locator('.mbody h2').innerText(),/步行.*[1-9]\d* 米/);
      assert.equal(await page.locator('.mbody .meta').last().innerText(),`目的地：${floor} 层 · ${room}`);
      await settledMap(page,'仙林/教1');
      await page.screenshot({path:join(output,`${name}-inside-${floor}.png`),fullPage:false});
      await page.getByRole('button',{name:'查看楼层',exact:true}).click();
      await page.waitForURL(url=>url.searchParams.get('place')===to&&!url.searchParams.has('nav')&&url.searchParams.get('f')===floor);
      await page.locator('.mbody h2').filter({hasText:to.split('/')[1]}).waitFor();
      await page.waitForFunction(floor=>document.querySelector('.floors button[aria-pressed=true]')?.textContent===floor,floor);
      await settledMap(page,'仙林/教1');
      await page.screenshot({path:join(output,`${name}-floor-${floor}.png`),fullPage:false});
      results.push(`${name}: requested room origin and destination, indoor directions ending at a real door on floor ${floor}`);
    }
    await page.goto(mapUrl('仙林/教1-101','仙林/教2-101'));
    await page.locator('.steps li').last().filter({hasText:'到达房间教2-101'}).waitFor();
    assert.equal(await page.locator('.from input[name=origin]').inputValue(),'仙林/教1-101');
    assert.equal(await page.locator('.mbody .meta').first().innerText(),'到 教2-101');
    assert.match(await page.locator('.mbody h2').innerText(),/步行/);
    await settledMap(page,'仙林/教2');
    await page.screenshot({path:join(output,`${name}-entrance.png`),fullPage:false});
    const start = page.getByRole('button',{name:/^出发地 /});
    await start.click();
    const query = page.getByRole('combobox',{name:'搜索出发地'});
    await query.fill('教2');
    await query.press('Escape');
    // Search fields on Chromium consume the first Escape to clear the query.
    if (await query.isVisible() && await query.inputValue()==='') await query.press('Escape');
    await query.waitFor({state:'hidden'});
    assert(await start.evaluate(button=>document.activeElement===button));
    assert.equal(await page.locator('.from input[name=origin]').inputValue(),'仙林/教1-101');
    await start.click();
    await query.fill('教2');
    await page.getByRole('option',{name:'教2',exact:true}).click();
    await page.waitForURL(url=>url.searchParams.get('from')==='仙林/教2');
    await page.locator('.steps li').first().filter({hasText:'教2'}).waitFor();
    assert.equal(await page.locator('.from input[name=origin]').inputValue(),'仙林/教2');
    assert.match(await page.locator('.steps li').last().innerText(),/到达房间教2-101/);
    await page.goto(mapUrl('仙林/教1-101','仙林/教2-101','bike'));
    await page.getByRole('radio',{name:'骑行',exact:true,checked:true}).waitFor();
    await page.locator('.steps').getByText('到达教2入口',{exact:true}).waitFor();
    assert.match(await page.locator('.mbody h2').innerText(),/骑行/);
    assert.equal(await page.locator('.steps li').last().innerText(),'进入教2后，前往1 层 · 教2-101');
    await page.getByRole('radio',{name:'步行',exact:true}).click();
    await page.waitForURL(url=>!url.searchParams.has('mode'));
    await page.getByRole('radio',{name:'步行',exact:true,checked:true}).waitFor();
    await page.locator('.steps li').last().filter({hasText:'到达房间教2-101'}).waitFor();
    assert.deepEqual(errors,[]);
    results.push(`${name}: road arrival at the building entrance, real indoor continuation, immediate same-building change`);
    results.push(`${name}: shared bike URL preserves mode and choosing walk restores its default address`);
    await context.unrouteAll({behavior:'wait'});
    await context.close();
  }
  await writeFile(join(output,'result.json'),JSON.stringify({checkedAt:new Date().toISOString(),release:release.version,map:release.map_base,passed:results},null,2));
  console.log(`ok  ${results.length} real map route scenarios`);
} finally {await browser.close(); await site.close();}
