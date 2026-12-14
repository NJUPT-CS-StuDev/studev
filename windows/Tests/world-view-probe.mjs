// Inspect only the explicitly isolated test WebView2 profile, never a user's browser.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const [port, preview, out, mode] = process.argv.slice(2);
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const base = new URL(preview);
assert(base.origin==='https://studev.cn' || (base.hostname==='127.0.0.1' && base.protocol==='http:'));
assert.equal(base.pathname,'/world/');
let target;
for(let i=0;i<80&&!target;i++){
  const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).catch(()=>[]);
  target=targets.find(t => { try { const u=new URL(t.url); return t.type==='page' && u.origin===base.origin && u.pathname==='/world/' && u.searchParams.get('embed')==='app' } catch { return false } });
  if(!target) await sleep(250);
}
assert(target,'No owned game target');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let seq=0;const pending=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data),pair=pending.get(m.id);if(!pair)return;pending.delete(m.id);m.error?pair[1](Error(m.error.message)):pair[0](m.result)};
function cdp(method,params={}){const id=++seq;return new Promise((ok,no)=>{const timer=setTimeout(()=>{pending.delete(id);no(Error(method+' timed out'))},15000);pending.set(id,[v=>{clearTimeout(timer);ok(v)},e=>{clearTimeout(timer);no(e)}]);ws.send(JSON.stringify({id,method,params}));})}
async function evaluate(expression){const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
// Production world host: the scene is inside the same-origin runtime iframe.
// A canvas's backing size or a native swap does not prove its parent is visible.
const name=mode==='resume'?'resume':'game';
const snap=async suffix=>{
  const s=await cdp('Page.captureScreenshot',{format:'png',fromSurface:true});
  await fs.writeFile(path.join(out,'world-'+suffix+'-content.png'),Buffer.from(s.data,'base64'));
};
let state=null;
try {
  const version=await cdp('Browser.getVersion');
  await evaluate(`(()=>{if(!window.__worldViewportProbe) {
    const marks=Object.create(null);
    window.__worldViewportProbe={marks};
    window.addEventListener('studev:world-state',e=>{
      if(['first-frame','world-frame','player-ready'].includes(e.detail?.type))
        marks[e.detail.type]??=performance.now();
    });
  } return true;})()`);
  for(let i=0;i<240;i++) {
    state=await evaluate(`(()=>{
      const box=v=>{if(!v)return null;const r=v.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};
      const get=s=>document.querySelector(s), frame=get('iframe[data-world-engine]'), pane=get('.world-game-pane');
      const r=box(frame), w=frame?.contentWindow, d=frame?.contentDocument, canvas=d?.querySelector('#canvas');
      const cx=r?r.x+r.w/2:0,cy=r?r.y+r.h/2:0, src=d?.body?.dataset.worldLaunchMode;
      const required=x=>!!(x?.crossOriginIsolated && typeof x.SharedArrayBuffer==='function' &&
        typeof x.WebAssembly?.promising==='function' && typeof x.WebAssembly?.Suspending==='function');
      return {host:location.pathname, presentation:new URLSearchParams(location.search).get('embed'),
        runtime:d?.location.pathname??null, ua:navigator.userAgent, topCapabilities:required(window),frameCapabilities:required(w),
        inner:[innerWidth,innerHeight],html:box(document.documentElement),body:box(document.body),pane:box(pane),frame:r,
        canvas:box(canvas),canvasBuffer:canvas?[canvas.width,canvas.height]:null, canvasOwnsCenter:!!canvas && d?.elementFromPoint(r?r.w/2:0,r?r.h/2:0)===canvas,
        frameOwnsCenter:!!frame && document.elementFromPoint(cx,cy)===frame,hidden:document.hidden,
        chrome:['body > .site-header','body > .phone-tabs','.world-game-tools > .return-to-map'].map(s=>box(get(s))),
        credits:box(get('.world-credit-disclosure > summary')),
        creative:src?JSON.parse(src).creative_mode:null, loading:!!get('.world-game-status'),
        marks:window.__worldViewportProbe.marks, observedByMs:performance.now()};
    })()`);
    if(state.runtime==='/world/runtime/' && state.canvasBuffer?.every(n=>n>1) && !state.loading) break;
    await sleep(500);
  }
  assert.equal(state.runtime,'/world/runtime/'); assert.equal(state.presentation,'app');
  assert(state.topCapabilities && state.frameCapabilities && !state.hidden,'Missing active host or iframe capabilities');
  const near=(v,w)=>Math.abs(v-w)<=2;
  for (const key of ['html','body','pane','frame'])
    assert(state[key]?.w>1 && state[key]?.h>1 && near(state[key].h,state.inner[1]),key+' does not fill viewport');
  assert(state.canvasBuffer?.every(n=>n>1) && state.canvas?.h>1 &&
         state.frameOwnsCenter && state.canvasOwnsCenter && !state.loading,'Canvas covered, clipped, or not playable');
  assert(state.chrome.every(box => !box || (!box.w&&!box.h)) && state.credits?.h>1,'Wrong chrome or lost attribution');
  assert.equal(state.creative,true,'Pinned pack did not declare creative mode');
  await snap(name);
  if(mode==='resume') {
    assert(await evaluate("window.__worldViewportProbe.tested===true"),'Game document recreated');
  }else{
    const center={x:state.frame.x+state.frame.w/2,y:state.frame.y+state.frame.h/2};
    await evaluate(`(()=>{const w=document.querySelector('iframe[data-world-engine]').contentWindow;
      const input={mouse:0,w:0,esc:0};window.__worldViewportProbe.input=input;
      w.addEventListener('pointerdown',e=>{if(e.isTrusted)input.mouse++},true);
      w.addEventListener('keydown',e=>{if(e.isTrusted&&e.code==='KeyW')input.w++;if(e.isTrusted&&e.code==='Escape')input.esc++},true);
      window.__worldViewportProbe.tested=true;return true})()`);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...center,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...center,button:'left',clickCount:1});
    for(const [key,code,vk,hold] of [['w','KeyW',87,480],['Escape','Escape',27,60]]) {
      await cdp('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk});
      await sleep(hold);await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk});
    }
    await sleep(500);state.input=await evaluate('window.__worldViewportProbe.input');
    await snap('after-escape'); // Review the actual pause menu pixels; a delivered Escape is not a menu pass.
    assert(state.input.mouse>0 && state.input.w>0,'Trusted input did not reach runtime');
  }
  await fs.writeFile(path.join(out,name+'.json'),JSON.stringify({version,state,targetId:target.id},null,2));
} catch(e) {
  await fs.writeFile(path.join(out,name+'-failure.json'),JSON.stringify({error:String(e),state},null,2));
  await snap(name+'-failure').catch(()=>{});throw e;
} finally {ws.close()}
