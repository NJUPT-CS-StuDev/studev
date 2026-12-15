import { launchMode } from './launch-mode';
import strings from '../../../design/strings.json';
import { arrivals, asset, worldRelease } from './assets';
import { CHANNEL, parseState, playerLabel, resolvePlace, type State } from './protocol';

interface EngineArgs { go: boolean; name: string; world: string }
declare const LuantiArgs: new () => EngineArgs;
declare const LuantiLauncher: { publishedWorldVersion?: number;
  new (options: {embedded: true; publishedWorld: {directory: 'njupt'; sha256: string}}): {
  setStorage(mode: 'volume'): void;
  setLang(lang: string, override: boolean): void;
  setConf(key: string, value: string): void;
  overrideConf(key: string, value: string): void;
  addPack(name: string, immutableUrl: string): Promise<void>;
  launch(args: EngineArgs): void;
  onprogress: (task: string, fraction: number) => void;
  onfirstframe: () => void;
  onworldframe: () => void;
  onerror: () => void;
  onexit: (code: number) => void;
  onterminaldata: (text: string) => void;
} };

const parentOrigin = location.origin;
const report = (state: State | { type: 'ready' }) => parent.postMessage({ channel: CHANNEL, ...state }, parentOrigin);
function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script'); // classic global launcher, not an ES module
    script.src = src; script.onload = () => resolve(); script.onerror = () => reject(new Error('Missing launcher'));
    document.head.append(script);
  });
}

async function start(at: unknown, nickname: unknown) {
  if (!crossOriginIsolated || !isSecureContext || typeof SharedArrayBuffer === 'undefined'
      || typeof WebAssembly === 'undefined' || !('Suspending' in WebAssembly) || !('promising' in WebAssembly)
      || !navigator.storage?.getDirectory) {
    report({ type: 'error', reason: 'unsupported' }); return;
  }
  const release = await worldRelease();
  const mode = launchMode(document.body.dataset.worldLaunchMode, release.world);
  // Load engine bytes only after an explicit launch and a verified release.
  // Match the classic script and streaming WASM request without running either early.
  for (const file of ['luanti.js', 'luanti.wasm']) {
    const hint = document.createElement('link');
    hint.rel = 'preload';
    hint.href = asset(release.engine, file);
    hint.as = file === 'luanti.js' ? 'script' : 'fetch';
    if (hint.as === 'fetch') {
      hint.crossOrigin = 'anonymous';
      hint.type = 'application/wasm';
    }
    document.head.append(hint);
  }
  const [arrival] = await Promise.all([
    typeof at === 'string' ? arrivals(release).then(idx => resolvePlace(idx, at, release.world)) : null,
    loadScript(asset(release.engine, 'launcher.js')),
  ]);
  if (arrival && 'reason' in arrival) report({ type: 'invalid-place', reason: arrival.reason });
  const pos = arrival && 'position' in arrival ? arrival.position : null;
  const diagnostics = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  if (LuantiLauncher.publishedWorldVersion !== 1) throw new Error('Published world storage unavailable');
  const launcher = new LuantiLauncher({ embedded: true, publishedWorld: { directory: 'njupt', sha256: release.world } });
  launcher.setStorage('volume'); // no silent fallback; opening two writers is not safe
  launcher.setLang('zh_CN', true);
  // Native --go bypasses mainmenu's world.mt -> session settings transfer.
  // Use the pinned world's actual values. Never use browser/user defaults for these two.
  launcher.overrideConf('creative_mode', String(mode.creative));
  launcher.overrideConf('enable_damage', String(mode.damage));
  launcher.setConf('touch_controls', matchMedia('(pointer:coarse)').matches ? 'true' : 'auto');
  // A free joystick centres on the first touch and moves only after a drag, and
  // touches right of the left third turn the camera: taps on the drawn stick do nothing.
  // The fixed stick moves as soon as a finger lands in its circle.
  launcher.overrideConf('fixed_virtual_joystick', 'true');
  // With tap interaction a quick tap on the camera side digs (instantly, in creative)
  // or places. Dig and place get their own buttons and a crosshair; the right side
  // of the screen only turns the view.
  launcher.overrideConf('touch_interaction_style', 'buttons_crosshair');
  launcher.overrideConf('studev_display_name', playerLabel(nickname, strings.world.guest));
  // Override even on ordinary joins: overrides persist in the volume across launches.
  launcher.overrideConf('studev_arrival', pos ? JSON.stringify(pos) : '');
  launcher.overrideConf('studev_observe_motion', diagnostics ? 'true' : 'false');
  const tasks = new Map(['wasm_module', ...['base','certs','world','studev_bridge'].flatMap(p =>
    [`download:${p}`,`install:${p}`])].map(name => [name, 0]));
  launcher.onprogress = (task, n) => {
    if (!Number.isFinite(n) || !tasks.has(task)) return;
    const prev = tasks.get(task)!; const progress = Math.max(prev, Math.max(0, Math.min(1, n)));
    if (prev === progress) return;
    tasks.set(task, progress);
    report({ type: 'progress', fraction: [...tasks.values()].reduce((a,b) => a+b,0) / tasks.size });
  };
  let drew = false, joined = false, acknowledged = false;
  const checkReady = () => {
    if (drew && joined && !acknowledged) {
      acknowledged = true;
      report({ type: 'player-ready' });
    }
  };
  launcher.onfirstframe = () => report({ type: 'first-frame' });
  launcher.onworldframe = () => { drew = true; report({ type: 'world-frame' }); checkReady(); };
  launcher.onerror = () => report({ type: 'error', reason: 'unavailable' });
  launcher.onexit = () => report({ type: 'error', reason: 'unavailable' });
  // On localhost only, replay tests observe the Lua player's get_pos() through real native
  // output. The receiver has no command, movement, or FS access; arbitrary text is discarded.
  {
    let partial = '';
    launcher.onterminaldata = (text) => {
      const lines = (partial + text).split(/\r?\n/);
      partial = (lines.pop() ?? '').slice(-4096);
      for (const line of lines) {
        if (line.trimEnd().endsWith('[studev-world] player-ready')) {
          joined = true; checkReady(); continue;
        }
        const refusal = /\[studev-world\] arrival-refused:(blocked-arrival|arrival-unloaded)\s*$/.exec(line);
        if (refusal) {
          report({ type: 'invalid-place', reason: refusal[1] === 'arrival-unloaded' ? 'arrival-unloaded' : 'blocked-arrival' });
          continue;
        }
        if (!diagnostics) continue;
        const at = line.indexOf('[studev-position] ');
        if (at < 0) continue;
        try {
          const msg = parseState(JSON.parse(line.slice(at + '[studev-position] '.length)));
          if (msg?.type === 'position') report(msg);
        } catch { /* Other terminal text is not telemetry. */ }
      }
    };
  }
  // addPack registers scheduler dependencies synchronously; launch waits for all to install.
  const packs = [launcher.addPack('world', asset(release.world, 'world.pack')),
    launcher.addPack('studev_bridge', asset(release.bridge, 'bridge.pack'))];
  const args = new LuantiArgs();
  args.go = true; args.world = '/luanti/worlds/njupt';
  // The protocol rejects non-ASCII names and truncating a Chinese nickname would lose it.
  // Luanti's single-player identity is stable; the mod sets its actual UTF-8 nametag.
  // Do not pass --name: Luanti would switch to HOST_AND_JOIN instead of local singleplayer.
  launcher.launch(args);
  await Promise.all(packs);
}
let started = false;
if (window.parent !== window) {
  addEventListener('message', event => {
    if (started || event.origin !== parentOrigin || event.source !== parent || event.data?.channel !== CHANNEL
      || event.data.type !== 'launch') return;
    started = true;
    void start(event.data.at, event.data.nickname).catch(() => report({ type: 'error', reason: 'unavailable' }));
  });
  report({ type: 'ready' });
}
