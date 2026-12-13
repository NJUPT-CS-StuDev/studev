(() => {
  'use strict';
  if (window !== top || location.pathname !== '/world/next/') return;
  const params = new URLSearchParams(location.search);
  const backend = params.get('backend'), viewport = params.get('measure-viewport');
  const fixture = globalThis.__coldManifest;
  delete globalThis.__coldManifest;
  const within = eye => fixture.refs.filter(r => Math.hypot(
    Math.max(r.bounds[0]-eye[0], 0, eye[0]-r.bounds[2]),
    Math.max(r.bounds[1]-eye[2], 0, eye[2]-r.bounds[3])) <= 52).map(r=>r.file).sort();
  const marks = {}, errors = [];
  const sample = () => {
    const parts = scene?.dataset.eye?.split(',');
    if (parts?.length !== 3 || parts.some(p=>!p.trim() || !Number.isFinite(Number(p)))) return null;
    return parts.map(Number);
  };
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[2]-b[2]);
  const geometry = () => ({css:[canvas.clientWidth,canvas.clientHeight],buffer:[canvas.width,canvas.height],
    viewport:[innerWidth,innerHeight],dpr:devicePixelRatio});
  const mark = name => marks[name] = performance.mark('scene:'+name).startTime;
  let scene, canvas, fixedGeometry, start, expected, before, input, below, motion, ready, done;
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  function finish(reason) {
    if (done) return;
    done = true;
    observer.disconnect();
    locate.disconnect();
    const resources = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter(e=>new URL(e.name).origin===location.origin)
      .map(e=>({path:new URL(e.name).pathname,startMs:e.startTime,endMs:e.responseEnd,
        encoded:e.encodedBodySize,decoded:e.decodedBodySize}));
    window.__worldReceipt = {schema:'cold-first-motion/1',success:reason==='complete',reason,
      spawn:params.get('camera'),backend,active:scene?.dataset.backend,viewport,finalView:scene?.dataset.viewMode,
      timeOrigin:performance.timeOrigin,capturedMs:performance.now(),marks,geometry:fixedGeometry,start,expected,input,below,motion,ready,
      secure:isSecureContext,focused:document.hasFocus() && document.activeElement===canvas,
      visible:document.visibilityState,errors,resources};
  }
  function completeIfReady() {
    if (motion && ready && marks['cold-key-up'] !== undefined) finish('complete');
  }
  window.addEventListener('error',e=>{if(e.message) errors.push(e.message.slice(0,180));});
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason).slice(0,180)));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)finish('hidden');});
  window.addEventListener('blur',()=>{if(start)finish('lost-focus');});
  for (const type of ['keydown','keyup','pointerdown','click','wheel']) {
    window.addEventListener(type,e=>{
      if (done || !scene?.contains(e.target)) return;
      if (start && e.target === canvas && e.isTrusted && e.code==='KeyW' && e.key.toLowerCase()==='w'
          && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if(type==='keydown' && !e.repeat && !input) {
          const eye=sample();
          if (!eye || dist(start,eye)>=.05) return finish('pre-input-drift');
          const at=mark('cold-key-down');
          input={eye,eventMs:e.timeStamp,trusted:true,code:e.code};
          below={eye,at};
          return;
        }
        if (type==='keydown' && e.repeat && input && marks['cold-key-up']===undefined) return;
        if (type==='keyup' && input && marks['cold-key-up']===undefined) {
          mark('cold-key-up');
          if (!motion) {
            // The controller has not yet published a >=5 cm sample for this hold.
            finish('released-before-motion');
          } else {
            // Run after the production keyup handler to let it clear the hold.
            queueMicrotask(completeIfReady);
          }
          return;
        }
      }
      e.stopImmediatePropagation(); e.preventDefault();
      if (start && e.isTrusted && type!=='keyup') finish('unexpected-input');
    },{capture:true,passive:false});
  }
  const observer = new MutationObserver(() => {
    const eye=sample();
    if (!eye) return;
    const g=geometry();
    if (!g.css[0] || !g.css[1] || !same(g.buffer,g.css.map(n=>Math.floor(n*Math.min(g.dpr,1.5))))
        || same(g.buffer,[300,150])) {
      if (start) finish('buffer-changed');
      return;
    }
    if (scene.dataset.backend!==backend || scene.dataset.viewMode!=='walk'
        || scene.querySelector('[data-status]')?.hidden!==true) return finish('wrong-scene');
    if (!start) {
      if (dist(fixture.spawn,eye)>=.1) return finish('spawn-mismatch');
      canvas.focus({preventScroll:true});
      if (!document.hasFocus() || document.activeElement!==canvas) return finish('not-focused');
      start=eye; expected=within(start); fixedGeometry=g;
      mark('first-render'); window.__worldFirst=true;
    }
    if (!same(g,fixedGeometry) || document.activeElement!==canvas) return finish('viewport-or-focus-changed');
    if (!input && dist(start,eye)>=.05) return finish('pre-input-drift');
    if (input && !motion) {
      if (dist(input.eye,eye)>=.05) motion={eye,at:mark('cold-first-motion')};
      else below={eye,at:performance.now()};
    }
    let blocks;
    try { blocks=JSON.parse(scene.dataset.blocks); }
    catch { return finish('missing-block-status'); }
    if (!['loaded','pending','failed'].every(k=>Number.isInteger(blocks[k]) && blocks[k]>=0))
      return finish('invalid-block-status');
    if (blocks.failed) return finish('block-failure');
    // A finished download can still be waiting to attach. Require the complete spawn
    // set, not just an empty network queue, and reject a changed streaming region.
    if (!ready && !same(within(eye),expected)) return finish('spawn-stream-region-changed');
    if (!ready && blocks.loaded===expected.length && !blocks.pending)
      ready={eye,at:mark('cold-near-ready'),blocks};
    completeIfReady();
  });
  const locate = new MutationObserver(() => {
    scene=document.querySelector('[data-world-next]');
    canvas=scene?.querySelector('canvas');
    if (!canvas) return;
    if (viewport==='matched') {
      canvas.style.setProperty('width','480px','important');
      canvas.style.setProperty('height','270px','important');
    }
    locate.disconnect();
    observer.observe(scene,{attributes:true,attributeFilter:['data-eye']});
  });
  locate.observe(document,{subtree:true,childList:true});
  mark('instrumented');
  setTimeout(()=>finish('timeout'),40000);
})();
