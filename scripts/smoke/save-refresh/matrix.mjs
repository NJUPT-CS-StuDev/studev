// Real singleplayer browser store; native test mod creates ONLY disposable
// profile markers, measures native nodes, and locks a separate comparison view.
import assert from 'node:assert/strict';
import {writeFile, readFile, mkdir, open as openFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {serveWorld} from '../world-origin.mjs';
const env=process.env,out=resolve(env.SAVE_EVIDENCE),dist=resolve(env.WORLD_DIST);
await mkdir(out,{recursive:true});
const server=await serveWorld(dist,resolve(env.EDGE_CONFIG));
const browser=await chromium.launch({executablePath:env.WORLD_CHROMIUM,args:['--use-angle=swiftshader','--use-gl=angle','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const ctx=await browser.newContext({viewport:{width:880,height:520},serviceWorkers:'block'}), rows=[];
const shell=await ctx.newPage();await shell.goto(server.origin+'/world/test/shell.html');
await shell.evaluate(()=>localStorage.setItem('website-profile-test','outside-world'));await shell.close();
async function dump(page,key){
 const h=await openFile(join(out,key+'.vol'),'w');
 await page.exposeFunction('profileBytes',async array=>{await h.write(Buffer.from(array,'base64'));});
 try{await page.evaluate(async()=>{
  const root=await navigator.storage.getDirectory(), f=await (await root.getFileHandle('luanti.vol')).getFile();
  for(let i=0;i<f.size;i+=1048576){const b=new Uint8Array(await f.slice(i,i+1048576).arrayBuffer());let s='';
   for(let k=0;k<b.length;k+=8192)s+=String.fromCharCode(...b.subarray(k,k+8192));await window.profileBytes(btoa(s));}
 });}finally{await h.close();}
}
async function play(key,q,options={}){
 if(!q.includes('stock'))for(let i=0;;i++){try{await readFile(join(dist,'candidate-ready'));break;}catch{assert.ok(i<360);await new Promise(ok=>setTimeout(ok,1000));}}
 const page=await ctx.newPage(), r={key,q};rows.push(r);page.setDefaultTimeout(120000);
 page.on('pageerror',e=>(r.errors??=[]).push(String(e)));
 page.on('console',m=>{if(/staged rebuild|published world: unchanged|save-proof|save-view|ModError/.test(m.text()))console.log(key,m.text().slice(0,155));});
 try{
  await page.goto(server.origin+'/world/test/?'+q);
  if(options.interrupt){await page.waitForFunction(()=>window.logs?.some(l=>l.includes('staged rebuild')));r.nativeTerrain=await page.evaluate(()=>!!window.terrain);assert.equal(r.nativeTerrain,false);return;}
  await page.waitForFunction(()=>window.failure||(window.proof&&window.terrain));assert.equal(await page.evaluate(()=>window.failure??null),null);
  r.proof=await page.evaluate(()=>window.proof);
  if(options.photo){await page.waitForFunction(()=>!!window.view);await page.waitForTimeout(3500);await page.screenshot({path:join(out,key+'.png')});r.view=await page.evaluate(()=>window.view);}
  if(options.walk){
    await page.waitForFunction(()=>!!window.motion);const start=await page.evaluate(()=>window.motion);
    await page.locator('canvas').first().click({position:{x:220,y:150}});await page.keyboard.down('w');await page.waitForTimeout(1400);await page.keyboard.up('w');
    await page.waitForFunction(a=>window.motion&&Math.hypot(window.motion.x-a.x,window.motion.z-a.z)>0.15,start,{timeout:14000});
    r.walk={start,end:await page.evaluate(()=>window.motion)};
  }
  if(options.reset){
    await page.evaluate(()=>window.studevRequestConfirmedReset());
    await page.waitForFunction(()=>window.proof?.metadata===''&&window.terrain);
    r.reset=await page.evaluate(()=>window.proof);
  }
  await page.evaluate(()=>exitLuanti());await page.waitForFunction(()=>window.ended);
  assert.equal(await page.evaluate(()=>localStorage.getItem('website-profile-test')),'outside-world');
  if(options.dump)await dump(page,key);
 }catch(e){r.error=String(e);r.state=await page.evaluate(()=>({error:window.failure,logs:window.logs?.slice(-22),proof:window.proof,terrain:window.terrain})).catch(()=>null);throw e;}
 finally{await page.close();await writeFile(join(out,'matrix.json'),JSON.stringify(rows,null,2));}
}
try{
 if(env.SYNTHETIC_ORIGINAL){
  const data=await readFile(resolve(env.SYNTHETIC_ORIGINAL));
  const p=await ctx.newPage();await p.goto(server.origin+'/world/test/shell.html');
  assert.equal(await p.evaluate(async()=>{const r=await navigator.storage.getDirectory();for await(const k of r.keys())return false;return true}),true);
  await p.exposeFunction('captureSlice',(i,n)=>data.subarray(i,i+n).toString('base64'));
  await p.evaluate(async n=>{const r=await navigator.storage.getDirectory(), w=await (await r.getFileHandle('luanti.vol',{create:true})).createWritable();
    for(let i=0;i<n;i+=1048576)await w.write(Uint8Array.from(atob(await window.captureSlice(i,1048576)),s=>s.charCodeAt(0)));await w.close();
  },data.length);await p.close();
  await play('actual-stock','v=0&stock&view&mark',{photo:true});
  await play('actual-current','v=1&view',{photo:true,dump:true});
  const [old,now]=rows;
  assert.equal(old.proof.metadata,'orchard-391');assert.equal(old.proof.inventory,'default:apple 7');
  assert.equal(old.proof.settings,true);assert.equal(now.proof.settings,false);
  assert.equal(now.proof.setting,old.proof.setting);
  assert.equal(now.proof.volume,old.proof.volume);assert.equal(now.proof.metadata,'');assert.equal(now.proof.mod,'');
  assert.notEqual(now.proof.inventory,'default:apple 7');assert.equal(now.proof.edit,'air');
  assert.ok(Math.hypot(now.proof.pos.x-49,now.proof.pos.z+811)<1);
  assert.equal(now.proof.nodes.find(n=>n.x===-139&&n.y===-16).node,'campus:mat_glass_blue');
  if(env.CHECK_MANUAL){
   await play('current-seeded','v=1&seed');
   await play('current-reset','v=1',{reset:true,dump:true});
   const z=rows.at(-1);
   assert.equal(z.proof.inventory,'default:apple 7');
   assert.equal(z.reset.inventory,'');assert.equal(z.reset.edit,'air');assert.equal(z.reset.metadata,'');assert.equal(z.reset.mod,'');assert.equal(z.reset.settings,false);
   assert.equal(z.reset.setting,old.proof.setting);assert.equal(z.reset.volume,old.proof.volume);
   assert.ok(Math.hypot(z.reset.pos.x-49,z.reset.pos.z+811)<1);
  }
 }else{
 await play('original','v=0&stock&seed',{walk:true,dump:true});
 await play('interrupted','v=1&interrupt',{interrupt:true});
 await play('original-restored','v=0&stock&view',{photo:true});
 await play('updated','v=1&view',{photo:true,dump:true});
 await play('second-visit','v=1&seed',{walk:true});
 await play('manual-reset','v=1',{reset:true,dump:true});
 await play('reset-reload','v=1',{walk:true});
 const [a,,recovered,b,,reset,again]=rows;
 for(const v of [a.proof,recovered.proof,reset.proof]){
  assert.equal(v.inventory,'default:apple 7');assert.equal(v.edit,'default:brick');assert.equal(v.metadata,'orchard-391');assert.equal(v.mod,'south-391');
 }
 for(const v of [b.proof,reset.reset,again.proof]){
  assert.notEqual(v.inventory,'default:apple 7');assert.equal(v.edit,'air');assert.equal(v.metadata,'');assert.equal(v.mod,'');
  assert.equal(v.setting,'0.731');assert.equal(Number(v.volume),.37);assert.equal(v.settings,false,'the pack, not an old save, owns world.mt');
  assert.ok(Math.hypot(v.pos.x-49,v.pos.z+811)<1,'fresh authored spawn');
 }
 const node=(r,x,y,z)=>r.proof.nodes.find(n=>n.x===x&&n.y===y&&n.z===z)?.node;
 assert.equal(node(recovered,-139,-16,-861),'air');assert.equal(node(b,-139,-16,-861),'campus:mat_glass_blue');
 assert.equal(node(recovered,-138,-16,-861),'air');assert.equal(node(b,-138,-16,-861),'campus:mat_tile_warm_grey');
 }
}finally{await ctx.close();await browser.close();await server.close();}
