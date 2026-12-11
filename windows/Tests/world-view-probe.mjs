// Inspect only the explicitly isolated test WebView2 profile, never a user's browser.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const [port, preview, out, mode] = process.argv.slice(2);
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const base = new URL(preview);
assert.equal(base.hostname, '127.0.0.1');
let target;
for(let i=0;i<80&&!target;i++){
  const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).catch(()=>[]);
  target=targets.find(t => t.type==='page' && t.url.startsWith(base.origin+'/world/'));
  if(!target) await sleep(250);
}
assert(target,'No owned game target');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let seq=0;const pending=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data),pair=pending.get(m.id);if(!pair)return;pending.delete(m.id);m.error?pair[1](Error(m.error.message)):pair[0](m.result)};
function cdp(method,params={}){const id=++seq;return new Promise((ok,no)=>{const timer=setTimeout(()=>{pending.delete(id);no(Error(method+' timed out'))},15000);pending.set(id,[v=>{clearTimeout(timer);ok(v)},e=>{clearTimeout(timer);no(e)}]);ws.send(JSON.stringify({id,method,params}));})}
async function evaluate(expression){const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
try {
  let state;
  for(let i=0;i<110;i++){
    state=await evaluate(`(()=>({url:location.href,title:document.title,crossOriginIsolated, sab:typeof SharedArrayBuffer==='function',jspi:typeof WebAssembly.Suspending==='function'&&typeof WebAssembly.promising==='function',canvas:Array.from(document.querySelectorAll('canvas')).map(c=>[c.width,c.height,c.getBoundingClientRect().width]),text:document.body?.innerText.slice(-650),terminalActive:window.terminalActive,hidden:document.hidden,readyState:document.readyState,ua:navigator.userAgent,elapsedMs:performance.now(),resourceCount:performance.getEntriesByType('resource').length, loaded:performance.getEntriesByType('resource').filter(e=>/\\.wasm|campus\\.pack/.test(e.name)).map(e=>({url:new URL(e.name).pathname,bytes:e.decodedBodySize,finishedMs:e.responseEnd}))}))()`);
    if(state.terminalActive===false&&state.canvas.some(c=>c[0]>1&&c[1]>1&&c[2]>1)&&state.loaded.some(r=>r.url.includes('campus.pack')))break;
    await sleep(500);
  }
  assert.equal(state.terminalActive,false,'Luanti never reported its first SDL swap');
  assert(state.loaded.some(r=>r.url.endsWith('/campus.pack') && r.bytes>0),'Campus pack did not finish loading');
  if(mode!=='resume'){
    // The prototype can draw a loading menu before the campus arrives. Capture the playable view separately.
    const swapObservedByMs=state.elapsedMs;
    await fs.writeFile(path.join(out,'first-swap-bound.json'),JSON.stringify({swapObservedByMs,terminalActive:state.terminalActive}));
    await sleep(9500);
    const href=await evaluate('location.href'); assert.equal(href,state.url);
    const tip=await evaluate("(()=>{let e=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Got it');if(!e)return null;let r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    if(tip){await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...tip,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...tip,button:'left',clickCount:1});await sleep(200);}
    state.playTitle=await evaluate('document.title');
    assert(!/\[(主菜单|Main Menu)\]/i.test(state.playTitle),'Still in engine menu, not a playable scene');
    state.playText=await evaluate("document.body.innerText.slice(-480)");
    await evaluate("window.__worldSmoke={key:0,mouse:0,wasTrusted:true,token:'first-document'};window.addEventListener('keydown',e=>{window.__worldSmoke.key++;window.__worldSmoke.wasTrusted&&=e.isTrusted},true);window.addEventListener('pointerdown',e=>{window.__worldSmoke.mouse++;window.__worldSmoke.wasTrusted&&=e.isTrusted},true);true");
    const rect=await evaluate("(()=>{let r=document.querySelector('canvas').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...rect,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...rect,button:'left',clickCount:1});
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW',windowsVirtualKeyCode:87});
    await sleep(480);
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW',windowsVirtualKeyCode:87});
    state.input=await evaluate("window.__worldSmoke");
    assert(state.input.key>=1&&state.input.mouse>=1&&state.input.wasTrusted,'Native WebView2 input did not reach DOM');
  }else {
    state.sameDocument=await evaluate("window.__worldSmoke?.token==='first-document'");assert(state.sameDocument,'Game document was recreated instead of resumed');
  }
  const name=mode==='resume'?'resume':'game';const version=await cdp('Browser.getVersion');
  assert(state.crossOriginIsolated&&state.sab&&state.jspi,'WebView2 lacks required capabilities');
  const s=await cdp('Page.captureScreenshot',{format:'png',fromSurface:true});
  await fs.writeFile(path.join(out,'world-'+name+'-content.png'),Buffer.from(s.data,'base64'));
  await fs.writeFile(path.join(out,name+'.json'),JSON.stringify({version,state,targetId:target.id},null,2));
  assert(!state.hidden,'Visible game reports hidden');
  assert(state.canvas.some(c=>c[0]>1&&c[1]>1&&c[2]>1),'No visible canvas');
  if(mode!=='resume'){
    const sample=await evaluate(`(async()=>{const bytes=new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,2,9,1,1,109,3,103,101,116,0,0,7,7,1,3,114,117,110,0,0]);const {instance}=await WebAssembly.instantiate(bytes,{m:{get:new WebAssembly.Suspending(async()=>42)}});return {jspiRoundTrip:await WebAssembly.promising(instance.exports.run)(),sharedMemory:new Int32Array(new SharedArrayBuffer(4)).length}})()`);
    assert.equal(sample.jspiRoundTrip,42);
    await fs.writeFile(path.join(out,'wasm.json'),JSON.stringify(sample));
  }
}finally{ws.close()}
