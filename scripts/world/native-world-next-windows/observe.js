(() => {
  'use strict';
  if (window !== top || location.pathname !== '/world/next/') return;
  // Do not mix physical interactions with the isolated keyboard replay.
  for(const type of ['pointerdown','keydown','keyup','click','wheel']) {
    window.addEventListener(type,event=>{
      if(event.isTrusted && event.target?.closest?.('[data-world-next]')) {
        event.stopImmediatePropagation();event.preventDefault();
      }
    },{capture:true,passive:false});
  }
  const params = new URLSearchParams(location.search);
  const spawn = params.get('camera'), backend = params.get('backend');
  const viewportMode = params.get('measure-viewport') || 'legacy';
  const matrix = viewportMode !== 'legacy';
  const blockLog=[]; let currentBlocks;
  const errors = [], marks = {}, flags = new Set(), frames = [], route = [], snapshots = [];
  let scene, canvas, status, first, stillStart, start, firstEye, lockedSize, prior, pending, phase = 'loading';
  const keys = ['s','w'];
  const mark = name => {marks[name] = performance.mark('scene:'+name).startTime;};
  const coord = () => scene.dataset.eye.split(',').map(Number);
  const press = (down,key) => canvas.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',
    {key,code:'Key'+key.toUpperCase(),bubbles:true,cancelable:true}));
  const resource = e => ({path:new URL(e.name).pathname, startMs:e.startTime, endMs:e.responseEnd,
    encoded:e.encodedBodySize, decoded:e.decodedBodySize, transfer:e.transferSize});
  const requests = () => [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
    .filter(e=>e.name.startsWith(location.origin+'/')).map(resource);
  const geometry = () => {
    const r = canvas.getBoundingClientRect();
    return {css:[r.width,r.height],buffer:[canvas.width,canvas.height],left:r.left,top:r.top,
      viewport:[innerWidth,innerHeight],dpr:devicePixelRatio};
  };
  function stop(success,reason) {
    if (pending) press(false,pending);
    observer.disconnect();
    locate.disconnect();
    window.__worldReceipt={success,reason,spawn,backend,active:scene?.dataset.backend,
      finalView:scene?.dataset.viewMode,mode:phase,viewportMode,marks,frames,route,snapshots,errors,blockLog,
      flags:[...flags],geometry:canvas?geometry():null,secure:isSecureContext,focused:document.hasFocus(),
      visible:document.visibilityState,resources:requests(), timeOrigin:performance.timeOrigin};
  }
  window.addEventListener('error',e=>{if(e.message) errors.push(e.message.slice(0,180));});
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason).slice(0,180)));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flags.add('hidden');});
  window.addEventListener('blur',()=>{if(stillStart)flags.add('lost-focus');});
  const observer = new MutationObserver(() => {
    if (!scene || !scene.dataset.eye) return;
    const t=performance.now();
    if (matrix) {
      const g = geometry();
      const expected = [canvas.clientWidth,canvas.clientHeight].map(n=>Math.floor(n*Math.min(g.dpr,1.5)));
      if (g.buffer[0]!==expected[0] || g.buffer[1]!==expected[1] ||
          (g.buffer[0]===300 && g.buffer[1]===150)) {
        if (first) flags.add('buffer-changed');
        return;
      }
      const size=JSON.stringify([g.css,g.buffer,g.viewport,g.dpr]);
      if (lockedSize && lockedSize!==size) flags.add('buffer-changed');
      lockedSize=size;
    }
    if (!first) {
      first=t; mark('first-render');
      window.__worldFirst=true;
      if (scene.dataset.backend!==backend) return stop(false,'wrong-backend');
      canvas.scrollIntoView({block:'center',behavior:'instant'});canvas.focus({preventScroll:true});
      snapshots.push({name:'first-render',at:t,eye:coord(),geometry:geometry(),resources:requests()});
      phase='warm';
    }
    if (scene.dataset.blocks && scene.dataset.blocks!==currentBlocks) {
      currentBlocks=scene.dataset.blocks;
      const block=JSON.parse(currentBlocks);
      blockLog.push({at:t,phase,...block});
      if(block.failed)flags.add('block-failure');
      if(!block.pending && !block.failed && !marks['nearby-ready']) mark('nearby-ready');
    }
    if (document.hidden) flags.add('hidden');
    if (scene.dataset.viewMode!=='walk') flags.add('mode-changed');
    if (status && !status.hidden) flags.add('status-showing');
    if (phase==='warm' && t-first >= 5000) {
      phase='stationary'; stillStart=t; mark('stationary-start');
      snapshots.push({name:'stationary-start',at:t,eye:coord(),geometry:geometry()});
      canvas.focus({preventScroll:true});
    }
    if (phase==='stationary' && t-stillStart>=10000) {
      mark('stationary-end');
      frames.push([phase,t,...coord()]);
      snapshots.push({name:'stationary-end',at:t,eye:coord(),geometry:geometry()});
      if(spawn!=='W1') return stop(true,'complete');
      phase='walk'; start=t;firstEye=coord();mark('walk-start');
    }
    if (phase==='walk') {
      const eye=coord();
      if (!marks['first-route-motion'] && Math.hypot(eye[0]-firstEye[0],eye[2]-firstEye[2])>=0.05)
        mark('first-route-motion');
      const leg=Math.floor((t-start)/6000);
      if(leg>=keys.length) {
        mark('walk-end');frames.push([phase,t,...coord()]);
        snapshots.push({name:'walk-end',at:t,eye:coord(),geometry:geometry()});
        return stop(true,'complete');
      }
      if(prior!==leg) {
        if(pending) press(false,pending);
        pending=keys[leg];prior=leg;
        route.push({at:t,leg,key:pending,eye:coord()});
        press(true,pending);
      }
    }
    frames.push([phase,t,...coord()]);
  });
  const locate = new MutationObserver(() => {
    scene=document.querySelector('[data-world-next]');
    if(!scene) return;
    canvas = scene.querySelector('canvas');
    if(!canvas) return;
    // Override only the canvas CSS, before arming the buffer observer.
    if (viewportMode === 'matched') {
      canvas.style.setProperty('width','480px','important');
      canvas.style.setProperty('height','270px','important');
    }
    status = scene.querySelector('[data-status]');
    locate.disconnect();
    observer.observe(scene,{attributes:true,attributeFilter:['data-eye']});
  });
  locate.observe(document,{subtree:true,childList:true});
  mark('instrumented');
  setTimeout(()=>{if(!window.__worldReceipt)stop(false,'timeout');},65000);
})();
