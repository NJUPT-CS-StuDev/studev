// Run on Windows with Node 22+, JDK, SDK build-tools 36.0.0 and a test AVD.
// Usage: node android-webview-smoke.mjs SITE_TAR_GZ SHA256 NEW_OUTPUT_DIR [AVD] [auto|host]
// For SDK build only, use --build-only in place of AVD; this does not invoke adb or the emulator.
// The smoke checks load/backend only. No JS bridge or external resources.
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve, extname, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const [archive, sha256, output, avd='studev-2', gpu='auto'] = process.argv.slice(2);
const buildOnly = avd === '--build-only';
if (!['auto','host'].includes(gpu)) throw Error('Unknown AVD graphics mode');
const here = fileURLToPath(new URL('.', import.meta.url));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk || !output || existsSync(output)) throw Error('Need SDK, pinned site archive and a new output directory');
const hash = data => createHash('sha256').update(data).digest('hex');
if (hash(readFileSync(archive)) !== sha256) throw Error('Site SHA mismatch');
const tools = join(sdk,'build-tools','36.0.0');
const platform = join(sdk,'platforms','android-36','android.jar');
const adbPath = join(sdk,'platform-tools','adb.exe');
const emulator = join(sdk,'emulator','emulator.exe');
const pkg = 'dev.studev.worldnext.smoke';
const scratch = mkdtempSync(join(tmpdir(),'studev-world-next-'));
const site = join(scratch,'site');
const result = resolve(output);
mkdirSync(result);
mkdirSync(site);
const run = (exe,args,optional=false,binary=false,timeout=60000) => {
  const r = spawnSync(exe,args,{cwd:scratch,timeout,windowsHide:true,maxBuffer:16*1024*1024});
  if (r.error || r.status !== 0) {
    if (optional) return null;
    throw Error(exe+' exited '+r.status+': '+(r.error || r.stderr.toString().slice(-1500)));
  }
  return binary ? r.stdout : r.stdout.toString().trim();
};
const adb = (...args) => run(adbPath,args);
const serial = 'emulator-5584';
const device = (...args) => adb('-s',serial,...args);
const shell = (...args) => device('shell',...args);
const read = (name) => run(adbPath,['-s',serial,'exec-out','run-as',pkg,'cat','files/'+name],true,true);
const build = () => {
  const jars = join(tools,'lib');
  const classes = join(scratch,'classes'), dex = join(scratch,'dex');
  mkdirSync(classes);
  mkdirSync(dex);
  run(join(tools,'aapt2.exe'), ['compile','--dir',join(here,'res'),'-o','res.zip']);
  run(join(tools,'aapt2.exe'), ['link','-I',platform,'--manifest',join(here,'AndroidManifest.xml'),'-o','raw.apk','res.zip']);
  run('javac.exe',['--release','11','-cp',platform,'-d',classes,join(here,'PreviewActivity.java')]);
  const inputs = readdirSync(classes,{recursive:true}).filter(s=>s.endsWith('.class')).map(s=>join(classes,s));
  run('java.exe',['-cp',join(jars,'d8.jar'),'com.android.tools.r8.D8','--min-api','28','--lib',platform,'--output',dex,...inputs]);
  run('jar.exe',['uf','raw.apk','-C',dex,'classes.dex']);
  run(join(tools,'zipalign.exe'),['-f','4','raw.apk','aligned.apk']);
  // Fresh disposable emulator-only signing key, never a product key.
  run('keytool.exe',['-genkeypair','-alias','demo','-keystore','ephemeral.p12','-keyalg','RSA','-keysize','2048',
    '-validity','2','-dname','CN=Emulator Smoke','-storepass','android','-keypass','android']);
  run('java.exe',['-jar',join(jars,'apksigner.jar'),'sign','--ks','ephemeral.p12','--ks-pass','pass:android',
    '--out','smoke.apk','aligned.apk']);
  run('java.exe',['-jar',join(jars,'apksigner.jar'),'verify','smoke.apk']);
};
const mime = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json',
  '.glb':'model/gltf-binary','.wasm':'application/wasm','.svg':'image/svg+xml','.woff2':'font/woff2',
  '.png':'image/png','.webp':'image/webp','.html':'text/html; charset=utf-8'};
const server = createServer((req,res) => {
  const path = decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
  const file = resolve(site,'.'+path+(path.endsWith('/')?'index.html':''));
  if (req.method !== 'GET' || !file.startsWith(site+sep) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  try {
    const bytes = readFileSync(file);
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
let avdProcess, connected = false, installed = false, reverse = null;
const check = async (id, backend) => {
  const tag = id+'-'+backend;
  const filename = join(result,tag);
  shell('am','force-stop',pkg);
  shell('run-as',pkg,'rm','-f','files/'+id+'.json','files/'+id+'.png');
  shell('am','start','-W','-n',pkg+'/.PreviewActivity','--es','camera',id,'--es','backend',backend,'--ei','port',reverse);
  for (let tries = 0; tries < 95; tries++) {
    await sleep(1000);
    const receipt = read(id+'.json');
    if (!receipt || receipt[0] !== 123) continue;
    let report;
    try {report = JSON.parse(receipt.toString());} catch {continue;}
    writeFileSync(filename+'.json',receipt);
    if (report.pixelCopyCode === 0) {
      const picture = read(id+'.png');
      if (picture?.readUInt32BE(0) !== 0x89504e47) throw Error('Invalid PixelCopy PNG');
      writeFileSync(filename+'.png',picture);
    }
    if (report.loaded) {
      await sleep(3000);
      const focus = shell('dumpsys','window','windows').split('\n').find(l=>l.includes('mCurrentFocus='));
      if (!focus?.includes(pkg)) {
        const resumed = shell('dumpsys','activity','activities').split('\n').find(l=>l.includes('topResumedActivity='));
        if (!resumed?.includes(pkg)) throw Error('Refusing unrelated screen capture');
      }
      const display = run(adbPath,['-s',serial,'exec-out','screencap','-p'],false,true);
      if (display.readUInt32BE(0) !== 0x89504e47) throw Error('Invalid display PNG');
      writeFileSync(filename+'-display.png',display);
    }
    console.log(tag,JSON.stringify(report));
    return report.loaded;
  }
  throw Error('No WebView receipt for '+tag);
};
try {
  run('tar.exe',['-xzf',resolve(archive),'-C',site]);
  if (!existsSync(join(site,'world','next','index.html'))) throw Error('Not a world next site');
  if (buildOnly) {
    build();
    copyFileSync(join(scratch,'smoke.apk'),join(result,'probe.apk'));
    const manifest = readFileSync(join(site,'world','next','assets','manifest.json'));
    writeFileSync(join(result,'site.json'),JSON.stringify({archiveSha256:sha256,
      manifestSha256:hash(manifest),scope:'build_only',app:pkg},null,2)+'\n');
  } else {
    if (/^emulator-/m.test(adb('devices')) || /qemu-system|emulator\.exe/i.test(run('tasklist.exe',['/FO','CSV','/NH'])))
      throw Error('An emulator is already running; not starting a second');
    if (!run(emulator,['-list-avds']).split(/\r?\n/).includes(avd)) throw Error('Missing emulator');
    build();
    console.log('Temporary app ready.');
    await new Promise((accept,reject)=>server.listen(0,'127.0.0.1',accept).once('error',reject));
    const port = String(server.address().port);
    avdProcess = spawn(emulator,['-avd',avd,'-port','5584','-read-only','-no-snapshot','-no-window','-no-audio','-no-boot-anim',...(gpu==='host'?['-gpu','host']:[])],
      {cwd:scratch,windowsHide:true,stdio:'ignore'});
    for (let attempt=0; attempt<120; attempt++) {
      await sleep(1250);
      if (avdProcess.exitCode !== null) throw Error('AVD stopped: '+avdProcess.exitCode);
      if (!adb('devices').includes(serial+'\tdevice')) continue;
      const name = device('emu','avd','name').split(/\r?\n/)[0].trim();
      if (name !== avd) throw Error('AVD ownership check failed');
      connected = true;
      if (shell('getprop','sys.boot_completed') === '1') break;
    }
    if (!connected || shell('getprop','sys.boot_completed') !== '1') throw Error('AVD boot incomplete');
    console.log('AVD ready.');
    if (run(adbPath,['-s',serial,'shell','pm','path',pkg],true)) throw Error('Temporary package name already installed');
    if (!device('install','-t',join(scratch,'smoke.apk')).includes('Success')) throw Error('Smoke install failed');
    installed = true;
    console.log('Temporary WebView package installed.');
    device('reverse','--no-rebind','tcp:'+port,'tcp:'+port);
    reverse = port;
    shell('input','keyevent','KEYCODE_WAKEUP');
    shell('wm','dismiss-keyguard');
    const manifest = readFileSync(join(site,'world','next','assets','manifest.json'));
    writeFileSync(join(result,'site.json'),JSON.stringify({archiveSha256:sha256, manifestSha256:hash(manifest),
      device:'Android emulator',avd,app:pkg,network:'trusted loopback over adb reverse',gpu:gpu==='host'?'host':'AVD default',
      surfaceFlingerGles:shell('dumpsys','SurfaceFlinger').split('\n').find(l=>l.startsWith('GLES:'))},null,2)+'\n');
    for (const id of ['W1','P4']) {
      if (!await check(id,'auto')) await check(id,'webgl2');
    }
  }
} finally {
  if (connected && avdProcess?.exitCode === null) {
    if (reverse) run(adbPath,['-s',serial,'reverse','--remove','tcp:'+reverse],true);
    if (installed) run(adbPath,['-s',serial,'uninstall',pkg],true);
    run(adbPath,['-s',serial,'emu','kill'],true);
  }
  if (avdProcess && avdProcess.exitCode === null) {
    for (let i=0; i<15 && avdProcess.exitCode===null; i++) await sleep(1000);
    if (avdProcess.exitCode===null) avdProcess.kill();
  }
  server.close();
  await sleep(1500);
  // ADB or emulator helpers can briefly retain Windows handles after exit.
  if (existsSync(scratch)) {
    const cleaned=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "Remove-Item -LiteralPath '" + scratch.replaceAll("'", "''") + "' -Recurse -Force -ErrorAction Stop"],
      {cwd:here,windowsHide:true,timeout:15000});
    if (cleaned.status !== 0 && existsSync(scratch)) console.warn('Temporary directory remained open.');
  }
  if (existsSync(scratch)) rmSync(scratch,{recursive:true,force:true,maxRetries:6,retryDelay:500});
}
