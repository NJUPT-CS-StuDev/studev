import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const origin = new URL(process.env.WORLD_NEXT_ORIGIN ?? 'http://127.0.0.1:4368');
const out = process.env.WORLD_NEXT_EVIDENCE ?? '/tmp/world-next-lighting';
const names = (process.env.WORLD_NEXT_LIGHTING_VIEWS ?? 'west-stair,P4').split(',');
await mkdir(out,{recursive:true});
for (const backend of ['webgl2','webgpu']) {
  const args = ['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
  if (backend==='webgpu') args.push('--enable-unsafe-webgpu','--use-vulkan=swiftshader','--enable-features=Vulkan');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN,args});
  try {
    for (const name of names) for (const shadow of ['off','on','contact']) {
      const page = await browser.newPage({viewport:{width:1100,height:920}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>r.request().url().startsWith(origin.origin+'/') ? r.continue() : r.abort());
      await page.goto(new URL('/world/next/?backend='+backend+'&camera='+name+'&shadow-check='+(shadow==='off'?'off':'on')+'&ao-check='+(shadow==='contact'?'on':'off'),origin).href);
      await page.addStyleTag({content:'.viewport { width:960px !important; height:540px !important; }'});
      await page.locator('[data-backend="'+backend+'"]').waitFor({timeout:45000});
      // First shadows may not populate until a later submission.
      await page.waitForTimeout(1500);
      const receipt = JSON.parse(await page.locator('[data-light-check]').getAttribute('data-light-check'));
      assert.ok(receipt.treeInstances > 0);
      assert.ok(receipt.bakedReceivers > 0);
      assert.equal(receipt.shadows,shadow!=='off');
      assert.equal(receipt.contactAo,shadow==='contact');
      const key=join(out,backend+'-'+name+'-'+shadow);
      await page.locator('[data-world-next] canvas').screenshot({path:key+'.png'});
      assert.deepEqual(errors,[]);
      await writeFile(key+'.json',JSON.stringify(receipt));
      await page.close();
    }
    for (const name of names) {
      const readImage = mode => readFile(join(out,backend+'-'+name+'-'+mode+'.png'))
        .then(bytes=>sharp(bytes).removeAlpha().raw().toBuffer());
      const [a,b] = await Promise.all([readImage('off'),readImage('on')]);
      assert.equal(a.length,b.length);
      let changed=0, darker=0;
      for(let i=0;i<a.length;i+=3){
        const delta=((a[i]-b[i])*.2126+(a[i+1]-b[i+1])*.7152+(a[i+2]-b[i+2])*.0722);
        if(Math.abs(delta)>8) changed++;
        if(delta>8) darker++;
      }
      assert.ok(changed>100 && darker>100,'Direct shadow switch should measurably darken surfaces');
      const contact = await readImage('contact');
      assert.equal(contact.length,b.length);
      let contacts = 0;
      for(let i=0;i<b.length;i+=3) {
        if ((b[i]-contact[i])*.2126+(b[i+1]-contact[i+1])*.7152+(b[i+2]-contact[i+2])*.0722 > 3) contacts++;
      }
      assert.ok(contacts > 10, 'Contact AO must affect at least part of the unbaked scene');
      console.log(JSON.stringify({backend,view:name,changed,darker,contacts,pixels:a.length/3}));
    }
  } finally { await browser.close(); }
}
