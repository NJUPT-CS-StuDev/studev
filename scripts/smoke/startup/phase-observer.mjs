// Runs only inside a Playwright-created local context. Never shipped with the client.
export function installPhaseObserver() {
  if (!['127.0.0.1','localhost'].includes(location.hostname)) return;
  const rows = [];
  const mark = (name, detail) => rows.push({ name, t:performance.timeOrigin + performance.now(), ...(detail === undefined ? {} : { detail }) });
  Object.defineProperty(window, '__worldDiagnosticPhases', { value:rows });
  if (window === top) {
    addEventListener('studev:world-state', ({ detail:state }) => {
      if (['first-frame','world-frame','player-ready','error'].includes(state.type)) mark('host.' + state.type);
      if (state.type === 'position' && state.phase === 'join') mark('host.join');
    });
    return;
  }
  if (location.pathname !== '/world/runtime/') return;
  // 13ce90c constructs imports synchronously just before calling instantiateStreaming.
  // Return the original promise, not our instrumented .then() promise. No fallback,
  // replacement bytes, module caching or altered imports are provided by the probe.
  for (const key of ['instantiateStreaming','instantiate']) {
    const original = WebAssembly[key];
    WebAssembly[key] = function(...args) {
      mark('wasm.' + key + '.importsSupplied');
      const promise = original.apply(this, args);
      promise.then(() => mark('wasm.' + key + '.resolved'), () => mark('wasm.' + key + '.rejected'));
      return promise;
    };
  }
  // The release sends its compiled module (cmd 1) to the initial pool of 22 workers;
  // cmd 3 from each worker acknowledges its own instantiation. Later workers aren't
  // part of this barrier. Observe the ACK without consuming, changing or replaying it.
  const send = Worker.prototype.postMessage;
  let issued = 0, ready = 0;
  const flags = new Set();
  const note = (name, detail) => { if (!flags.has(name)) { flags.add(name); mark(name, detail); } };
  Worker.prototype.postMessage = function(msg, ...rest) {
    if (msg?.cmd === 1 && msg.wasmModule instanceof WebAssembly.Module) {
      // Forwarded native log lines are optional sub-milestones; retain only named
      // markers and durations, never arbitrary terminal text, paths or nicknames.
      this.addEventListener('message', ({ data }) => {
        const line = data?.luantiLog;
        if (typeof line !== 'string') return;
        const mount = /volume: mounted at \/luanti in (\d+) ms/.exec(line);
        if (mount) note('native.volumeMounted', Number(mount[1]));
        const unpack = /emloop_install_pack: Installed (base|certs|world|studev_bridge) successfully/.exec(line);
        if (unpack) note('native.unpacked:' + unpack[1]);
        if (line.includes('ACTION[ServerStart]: World at [')) note('native.serverWorldStarted');
        if (line.includes('ACTION[ServerStart]: Server for gameid=') && line.includes('listening on')) note('native.serverListening');
        if (line.includes('ACTION[Server]:') && line.includes(' joins game.')) note('native.playerAccepted');
      });
      const slot = ++issued;
      if (slot > 22) return send.call(this, msg, ...rest);
      if (slot === 1) mark('pool.firstDispatch');
      if (slot === 22) mark('pool.lastDispatch');
      const onMessage = ({ data }) => {
        if (data?.cmd !== 3) return;
        this.removeEventListener('message', onMessage);
        mark('pool.workerReady', slot);
        if (++ready === 22) mark('pool.allReady');
      };
      this.addEventListener('message', onMessage);
    } else if (msg?.buffer instanceof SharedArrayBuffer && Number.isInteger(msg.addr)) {
      // volworker.js opens both SyncAccessHandles before storing READY=1. Its notify
      // broadcasts to all waiters; this read-only observer adds no writes or polling.
      const words = new Int32Array(msg.buffer, msg.addr, 10);
      const flag = 8;
      const signal = Atomics.waitAsync(words, flag, 0);
      mark('volume.openStart');
      const observed = () => mark('volume.handlesObserved', Atomics.load(words, flag));
      if (signal.async) signal.value.then(observed); else observed();
    }
    return send.call(this, msg, ...rest);
  };
  // The loader is a classic script. Capture its load event *before* the site's own
  // onload handler resolves; these functions exist now but no launch has started yet.
  document.addEventListener('load', event => {
    if (!(event.target instanceof HTMLScriptElement) || !event.target.src.endsWith('/launcher.js')) return;
    mark('launcher.loaded');
    const add = mtScheduler.addCondition, set = mtScheduler.setCondition;
    mtScheduler.addCondition = function(name, cb, deps) {
      const observe = typeof cb === 'function' && (/^installed:/.test(name) || ['fsReady','main_called'].includes(name));
      const traced = observe ? function(...args) {
        mark('begin.' + name); return cb.apply(this, args);
      } : cb;
      return add.call(this, name, traced, deps);
    };
    mtScheduler.setCondition = function(name) {
      mark('done.' + name);
      return set.call(this, name);
    };
  }, true);
}
