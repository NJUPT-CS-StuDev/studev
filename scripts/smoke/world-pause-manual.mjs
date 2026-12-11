// Drive actual native screens. No injected game commands, state, click force or fake reset.
import { chromium,devices } from 'playwright-core';
import {serveWorld} from './world-origin.mjs';
import {mkdir,writeFile} from 'node:fs/promises';import {resolve,join} from 'node:path';import * as readline from 'node:readline';
const dest=resolve(process.env.WORLD_EVIDENCE_DIR||'artifacts/world-pause');await mkdir(dest,{recursive:true});
const host=await serveWorld(resolve(process.env.WORLD_DIST||'dist'),resolve(process.env.WORLD_EDGE_CONFIG||'edgeone.json'));
const browser=await chromium.launch({executablePath:process.env.WORLD_CHROMIUM,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
let ctx,page,c,button,label;const out={browser:browser.version(),release:await (await fetch(host.origin+'/world/release.json')).json()};
async function shot(name){await page.waitForTimeout(900);const sess=await ctx.newCDPSession(page);const r=await sess.send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});await writeFile(join(dest,label+'-'+name+'.png'),Buffer.from(r.data,'base64'));await sess.detach();}
async function start(name){await ctx?.close();label=name;ctx=await browser.newContext({...name==='desktop'?{viewport:{width:1100,height:700}}:devices[name==='portrait'?'Pixel 7':'Pixel 7 landscape'],locale:'zh-CN',serviceWorkers:'block'});
await ctx.addInitScript(()=>{if(top===window){window.testState=[];addEventListener('studev:world-state',e=>{if(e.detail.type!=='progress')testState.push({...e.detail,t:performance.now()})});}});
page=await ctx.newPage();out[name]={errors:[],actions:[]};page.on('console',m=>{if(m.type()==='error'||/studev|pause|error/iu.test(m.text())) console.log('CONSOLE '+m.text().slice(0,380))});page.on('pageerror',e=>{out[name].errors.push(String(e));console.log(String(e))});
await page.goto(host.origin+'/world/?at='+encodeURIComponent('仙林/图书馆南侧停车场'),{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>testState.some(e=>e.type==='player-ready'||e.type==='error'),null,{timeout:120000});
c=page.frameLocator('iframe[data-world-engine]').locator('#canvas');button=page.frameLocator('iframe[data-world-engine]').locator('#campus_pause_touch');
const box=await c.boundingBox(),b=await button.boundingBox(),events=await page.evaluate(()=>testState);out[name].geometry={box,b,events};
if(b){const x=b.x+b.width/2,y=b.y+b.height/2;out[name].geometry.parent=await page.evaluate(({x,y})=>[document.elementFromPoint(x,y)?.tagName,document.elementFromPoint(x,y)?.className],{x,y});out[name].geometry.child=await button.evaluate(el=>{let a=el.getBoundingClientRect();return document.elementFromPoint(a.x+a.width*.5,a.y+a.height*.5)?.id});}
console.log(name,JSON.stringify(out[name].geometry));await shot('ready');}
async function pause(){if(label==='desktop'){await c.focus();await page.keyboard.press('Escape')}else await button.tap({timeout:5000});}
const rl=readline.createInterface({input:process.stdin,output:process.stdout});console.log('ready: type start desktop|landscape|portrait');for await (const cmd of rl){const [action,x,y,z]=cmd.trim().split(/\s+/);try{
if(action==='start')await start(x); else if(action==='pause') {await pause();await shot(x||'menu');} else if(action==='esc'){await page.keyboard.press('Escape');await shot(x||'esc');} else if(action==='click'){if(label==='desktop')await page.mouse.click(+x,+y);else await page.touchscreen.tap(+x,+y);await shot(z||'clicked');}else if(action==='shot')await shot(x); else if(action==='events') console.log(out[label].observed=await page.evaluate(()=>testState.slice())); else if(action==='key')await page.keyboard.press(x);else if(action==='end')break;
if(label){out[label].actions.push(cmd);await writeFile(join(dest,'report.json'),JSON.stringify(out,null,2)+'\n');}
console.log('finished '+cmd);
}catch(e){console.log('ERROR',String(e));}}
await browser.close();await host.close();
