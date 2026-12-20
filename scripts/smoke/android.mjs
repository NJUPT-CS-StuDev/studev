// Exercise the APK itself over the released campus data: an upgrade preserving its cache,
// then a fresh start, search, knowledge links, the map and a route.
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apk = process.argv[2];
const resume = process.argv.includes('--resume');
const personalOnly = process.argv.includes('--personal');
const routesOnly = process.argv.includes('--routes');
const entriesOnly = process.argv.includes('--entries');
const conversations = process.argv.includes('--conversations');
if (!apk || !existsSync(apk)) throw new Error(`no APK at ${apk}`);
const root = fileURLToPath(new URL('../..', import.meta.url));
const sdk = process.env.ANDROID_HOME ?? 'D:\\Dev\\Android\\Sdk';
const adbPath = join(sdk, 'platform-tools', 'adb.exe');
const avd = process.env.STUDEV_SMOKE_AVD ?? 'studev-2';
const buildTools = join(sdk, 'build-tools', '36.1.0');
const badging = execFileSync(join(buildTools, 'aapt.exe'), ['dump', 'badging', apk], { encoding: 'utf8' });
const app = /package: name='([^']+)'/.exec(badging)?.[1] ?? (() => { throw new Error(`no package in ${apk}`); })();
if (!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(app)) throw new Error(`invalid package identity: ${app}`);
const product = JSON.parse(readFileSync(join(root, 'product.json'), 'utf8'));
const origin = product.origin;
const release = JSON.parse(readFileSync(join(root, '.data/campus-release.json'), 'utf8'));
const data = join(root, 'public/data', release.version);
const { guide } = JSON.parse(readFileSync(join(data, 'calendar.json'), 'utf8'));
const knowledge = JSON.parse(readFileSync(join(data, 'knowledge/knowledge.json'), 'utf8'));
const ownSchedule = JSON.parse(readFileSync(join(data, `teaching/${release.teaching}/classes/B240402.json`), 'utf8')).meetings;
const { schedule: scheduleCopy, world: worldCopy } = JSON.parse(readFileSync(join(root, 'design/strings.json'), 'utf8'));
const examIndex = JSON.parse(readFileSync(join(data, `exams/${release.exams}/index.json`), 'utf8'));
const examChanges = JSON.parse(readFileSync(join(data, `exams/${release.exams}/changes.json`), 'utf8'));
const teachingClasses = JSON.parse(readFileSync(join(data, `teaching/${release.teaching}/classes.json`), 'utf8'));
const affectedExam = examChanges.find(change => teachingClasses.some(klass => klass.id === change.class));
const latestExam = examIndex.history.at(-1);
const ownExamChanges = examChanges.filter(change => change.version === latestExam.id && change.class === 'B240402');
const examImpact = Object.entries({ added: '新增', changed: '调整', removed: '已移除' })
    .map(([kind, label]) => [label, ownExamChanges.filter(change => change.change === kind).length])
    .filter(([, n]) => n).map(([label, n]) => `${label} ${n} 门`)[0] ?? scheduleCopy.classUnchanged;
if (!affectedExam || !examIndex.history.some(version => version.baseline)) throw new Error('the actual release has no exam baseline or affected class');
const navigationMeeting = ownSchedule.find(meeting => meeting.teachers.length > 0 && meeting.course.code);
const navigationExam = JSON.parse(readFileSync(join(data, `exams/${release.exams}/exams.json`), 'utf8'))[0];
const managedCourse = ownSchedule.find(meeting => meeting.course.name.includes('计算机通信与网络')) ?? ownSchedule[0];
const managedName = managedCourse.course.name.replace(/[（(].*?[)）]/g, '').trim();
const course = knowledge.courses.find(c => c.name === '数据结构');
const texts = new Map();
const textOf = path => {
    if (!texts.has(path)) texts.set(path, readFileSync(join(data, 'knowledge', path), 'utf8'));
    return texts.get(path);
};
// Prefer a short real explanation whose question has a visible link back to that exact topic.
const candidates = knowledge.topics.filter(t => t.taught_by.includes(course.id)).sort((a, b) => textOf(a.path).length - textOf(b.path).length);
let topic, reference, backlink;
for (const candidate of candidates) {
    for (const ref of candidate.references) {
        if (!knowledge.materials.some(m => m.path === ref.material && m.course === course.id)) continue;
        const section = textOf(ref.material).split(/^### /m).find(part => part.startsWith(`${ref.heading}\n`));
        const named = [...(section ?? '').matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].find(([, , href]) => decodeURIComponent(href) === candidate.path);
        if (named) { topic = candidate; reference = ref; backlink = named[1]; break; }
    }
    if (topic) break;
}
if (!topic) throw new Error('the released course has no question/topic backlink to exercise');
const places = JSON.parse(readFileSync(join(data, 'space/仙林/entities.json'), 'utf8'));
const model = JSON.parse(readFileSync(join(data, 'space/仙林/model.json'), 'utf8'));
const opening = places.find(place => place.id === product.campus.opens);
const floors = Object.entries(model.floors).filter(([id]) => id.startsWith(`${opening?.id}/`)).map(([, floor]) => floor.level).sort((a, b) => a - b);
const destination = places.find(place => place.id === '仙林/教1-101');
const start = places.find(place => place.id === '仙林/教1-102');
if (!opening || floors.length < 2 || !destination || !start) throw new Error('the released map has no opening floors or classroom route');
const evidence = process.env.STUDEV_SMOKE_DIR ?? 'D:\\Temp\\codex\\studev-android-smoke';
mkdirSync(evidence, { recursive: true });
// Where the time goes: every step line carries the elapsed time; the end reports UI dumps, adb calls and fixed waits.
const started = Date.now(), spent = { dump: [0, 0], adb: [0, 0], sleep: [0, 0] };
const clock = () => { const s = Math.round((Date.now() - started) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const timed = (kind, work) => { const t = Date.now(); try { return work(); } finally { spent[kind][0]++; spent[kind][1] += Date.now() - t; } };
const profile = () => Object.entries(spent).map(([kind, [n, ms]]) => `${kind} ${n}x ${(ms / 1000).toFixed(0)}s`).join(', ');
const sleep = ms => { spent.sleep[0]++; spent.sleep[1] += ms; return new Promise(done => setTimeout(done, ms)); };
let serial;
let startedEmulator = false;
// A rendered campus screenshot or a full UI dump easily passes Node's 1 MB default.
const ADB_BUFFER = 64 * 1024 * 1024;
const adb = (...args) => timed('adb', () => execFileSync(adbPath, [...(serial ? ['-s', serial] : []), ...args], { encoding: 'utf8', timeout: 120_000, maxBuffer: ADB_BUFFER }));

async function device() {
    const online = () => [...adb('devices').matchAll(/^(emulator-\d+)\s+device$/gm)].map(m => m[1]);
    const selected = () => online().find(id => execFileSync(adbPath, ['-s', id, 'emu', 'avd', 'name'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim() === avd);
    serial = selected();
    if (serial) return;
    console.log(`starting emulator ${avd}`);
    startedEmulator = true;
    spawn(join(sdk, 'emulator', 'emulator.exe'), ['-avd', avd, '-no-window', '-no-snapshot-save', '-no-audio'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    for (let i = 0; i < 120; i++) {
        serial = selected();
        if (serial && adb('shell', 'getprop', 'sys.boot_completed').trim() === '1') return;
        await sleep(2000);
    }
    throw new Error('the emulator did not finish booting');
}

/** `adb root` restarts adbd, and the device is listed again before the new daemon answers: wait for a root shell. */
async function asRoot() {
    for (let i = 0; i < 30; i++) {
        try { adb('root'); adb('wait-for-device'); if (adb('shell', 'id', '-u').trim() === '0') return; } catch { /* the daemon is restarting */ }
        await sleep(1000);
    }
    throw new Error('the owned emulator does not come back with a root shell');
}

/** Populate the selected emulator's ordinary release cache before the new release is public. */
async function seedRelease() {
    if (process.env.STUDEV_SMOKE_ONLINE === '1') return;
    if (!/^emulator-\d+$/.test(serial ?? '')) throw new Error('release seeding is restricted to the owned emulator');
    if (!/^[A-Za-z0-9._-]+$/.test(release.version)) throw new Error('invalid compiled release identity');
    await asRoot();
    const owner = adb('shell', 'stat', '-c', '%u:%g', `/data/user/0/${app}`).trim();
    if (!/^\d+:\d+$/.test(owner)) throw new Error(`invalid emulator app owner: ${owner}`);
    const cache = `/data/user/0/${app}/files/campus-v5`;
    adb('shell', 'mkdir', '-p', cache);
    adb('shell', 'chown', owner, `/data/user/0/${app}/files`);
    const facts = `${cache}${release.base}`;
    adb('shell', 'mkdir', '-p', facts);
    for (const entry of readdirSync(data)) {
        if (['space', 'knowledge', 'search', 'search-base', 'texts'].includes(entry)) continue;
        adb('push', join(data, entry), facts);
    }
    for (const base of [release.map_base, release.knowledge_base, release.search_base, release.texts_base, release.search_stable_base].filter(Boolean)) {
        const parent = `${cache}${base.slice(0, base.lastIndexOf('/'))}`;
        adb('shell', 'mkdir', '-p', parent);
        adb('push', join(root, 'public', base), parent);
    }
    adb('push', join(root, '.data/campus-release.json'), `${cache}/release.json`);
    adb('shell', 'chown', '-R', owner, cache);
    console.log(`seeded the real compiled release in the emulator cache: ${release.version}`);
}

const decode = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// One connected uiautomator for the whole run (android-screen/Screen.java): the same one-second idle wait and window
// XML as `uiautomator dump`, without its process start and accessibility connection (about 2 s) on every look.
let screenServer;
function installScreenReader() {
    const java = process.env.JAVA_HOME ?? 'D:\\Dev\\java\\jdk-21.0.13+9', build = join(evidence, 'android-screen');
    const source = fileURLToPath(new URL('./android-screen/Screen.java', import.meta.url));
    execFileSync(join(java, 'bin', 'javac.exe'), ['--release', '11', '-nowarn', '-cp', join(sdk, 'platforms', 'android-36', 'android.jar'), '-d', build, source], { stdio: 'ignore' });
    execFileSync(join(java, 'bin', 'java.exe'), ['-cp', join(buildTools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '26', '--output', build, join(build, 'Screen.class')]);
    adb('push', join(build, 'classes.dex'), '/data/local/tmp/screen.dex');
}
function startScreen() {
    // `adb shell` carries stdout and stderr over one socket, and the adb server's single event thread
    // stalls flushing to a client that stops reading: then every adb call times out. Node cannot read
    // a pipe while a synchronous adb call blocks it, so stderr goes straight to a file instead.
    const errors = openSync(join(evidence, 'screen-stderr.log'), 'a');
    const server = spawn(adbPath, ['-s', serial, 'shell', 'CLASSPATH=/system/framework/uiautomator.jar:/data/local/tmp/screen.dex app_process /system/bin Screen /data/local/tmp/screen.xml'], { stdio: ['pipe', 'pipe', errors] });
    closeSync(errors);
    // One request outstanding, one checksummed line in reply. EOF is not an empty view.
    const frames = createInterface({ input: server.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    server.stdin.on('error', () => server.kill());
    return {
        server,
        async ask() {
            server.stdin.write('1000\n');
            for (;;) {
                const { value, done } = await frames.next();
                if (done) return null;
                if (!value.startsWith('xml:') || !value.endsWith('.')) continue;
                if (value === 'xml:.') return '';
                return gunzipSync(Buffer.from(value.slice(4, -1), 'base64'), { maxOutputLength: ADB_BUFFER }).toString('utf8').replaceAll('\n', ' ');
            }
        },
    };
}
async function screenXml() {
    const t = Date.now();
    try {
        if (!screenServer) { installScreenReader(); screenServer = startScreen(); }
        const xml = await screenServer.ask();
        if (xml !== null) return xml;
        // A transport can close while a snapshot is in flight. Reobserve only
        // on the same emulator with the app still alive. Never replay input.
        adb('wait-for-device');
        if (adb('emu', 'avd', 'name').split(/\r?\n/)[0].trim() !== avd) throw new Error('the selected emulator changed');
        alive('UI reader disconnected', true);
        console.warn('Reconnecting the UI reader for ' + serial);
        screenServer = startScreen();
        const observed = await screenServer.ask();
        if (observed === null) throw new Error('the UI reader exited without a snapshot');
        return observed;
    } finally { spent.dump[0]++; spent.dump[1] += Date.now() - t; }
}
async function screen() {
    const xml = await screenXml();
    if (!xml) return [];
    return [...xml.matchAll(/<node\b[^>]*>/g)].flatMap(([node]) => {
        const attrs = Object.fromEntries([...node.matchAll(/([\w-]+)=(["'])([\s\S]*?)\2/g)].map(([, key, , value]) => [key, decode(value)]));
        const bounds = attrs.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
        return bounds && +bounds[3] > +bounds[1] && +bounds[4] > +bounds[2] ? [{ ...attrs, text: attrs.text ?? '', words: `${attrs.text}|${attrs['content-desc']}`, left: +bounds[1], top: +bounds[2], right: +bounds[3], bottom: +bounds[4], x: (+bounds[1] + +bounds[3]) / 2, y: (+bounds[2] + +bounds[4]) / 2 }] : [];
    });
}
const contains = (box, point) => box.left <= point.x && point.x <= box.right && box.top <= point.y && point.y <= box.bottom;
async function chooseSemester(label, step) {
    const scope = node => node['content-desc'] === '切换学期';
    const trigger = await find(scope, 'one semester switch is available');
    if ((await screen()).some(node => contains(trigger, node) && node.text.includes('本学期')))
        throw new Error('the current-term annotation belongs inside the picker');
    await tap(scope, 'open the semester picker');
    const current = await find(node => node.text === '本学期', 'identify the current term independently of the selection');
    const checked = (await screen()).filter(node => node.checked === 'true');
    if (checked.length !== 1) throw new Error('the semester picker must distinguish exactly one selected term');
    await capture(contains(checked[0], current) ? 'semester-options' : 'semester-options-away');
    // The selected option is checked but Android omits the click action from its accessibility node.
    await tap((node, nodes) => node.text === label && nodes.some(control =>
        (control.clickable === 'true' || control.checked === 'true') && control.enabled === 'true' && contains(control, node)), step);
    await find(scope, 'return to the same schedule view');
}
async function healthy(step, nodes, quiet = false) {
    nodes ??= await screen();
    const error = nodes.find(node => /暂时无法加载|暂时打不开|暂时看不了|暂时搜不出结果|没能加载|没能打开|搜索需要联网|搜索数据有误|地图加载失败|无法规划|找不到路线|没有可用路线/.test(node.text));
    if (error) throw new Error(`${step}: ${error.text}`);
    alive(step, quiet);
}
async function capture(name) {
    writeFileSync(join(evidence, `${name}.png`), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: ADB_BUFFER }));
    writeFileSync(join(evidence, `${name}.xml`), await screenXml());
}
function alive(step, quiet = false) {
    if (!adb('shell', 'pidof', app).trim()) throw new Error(`the app is gone after: ${step}\n${adb('logcat', '-d', '-b', 'crash')}`);
    const crash = adb('logcat', '-d', '-b', 'crash').trim();
    if (crash.includes(`Process: ${app},`) || crash.includes(`Cmdline: ${app}\n`) || crash.includes(`>>> ${app} <<<`)) throw new Error(`the app crashed during: ${step}\n${crash}`);
    if (!quiet) console.log(`ok  [${clock()}] ${step}`);
}
async function find(match, step, seconds = 20) {
    for (let i = 0; i < seconds * 2; i++) {
        const nodes = (await screen());
        const hit = nodes.find(node => typeof match === 'string' ? node.text === match || node.words.split('|').includes(match) : match(node, nodes));
        if (hit) return hit;
        alive(step, true);
        await sleep(500);
    }
    // Leave what was on screen instead, so a miss can be read without rerunning.
    await capture('missing');
    const seen = (await screen()).map(node => node.text).filter(Boolean).join(' | ');
    throw new Error(`not on screen after ${seconds}s: ${step}\non screen: ${seen}`);
}
async function tap(match, step, seconds) {
    const hit = await find(match, step, seconds);
    adb('shell', 'input', 'tap', String(Math.round(hit.x)), String(Math.round(hit.y)));
    await sleep(900);
    alive(step);
}
async function scrollFind(match, step, attempts = 12, direction = 1, distance = .50) {
    for (let i = 0; i < attempts; i++) {
        const nodes = (await screen());
        if (!nodes.length) { await sleep(500); continue; }
        const hit = nodes.find(node => typeof match === 'string' ? node.text === match || node.words.split('|').includes(match) : match(node, nodes));
        if (hit) return hit;
        await healthy(step, nodes, true);
        const width = Math.max(...nodes.map(node => node.right));
        const height = Math.max(...nodes.map(node => node.bottom));
        const x = String(Math.round(width * .55));
        const start = String(Math.round(height * (.53 + distance * direction / 2)));
        const end = String(Math.round(height * (.53 - distance * direction / 2)));
        adb('shell', 'input', 'swipe', x, start, x, end, '300');
        await sleep(300);
    }
    throw new Error(`not found while scrolling: ${step}; on screen: ${(await screen()).map(node => node.text).filter(Boolean).join(' | ')}`);
}
async function scrollTap(match, step, attempts, direction, distance) {
    const hit = await scrollFind(match, step, attempts, direction, distance);
    adb('shell', 'input', 'tap', String(Math.round(hit.x)), String(Math.round(hit.y)));
    await sleep(900);
    alive(step);
}
async function type(text, step) {
    adb('shell', 'input', 'text', text);
    await sleep(1200);
    alive(step);
}
async function enterCheckedJson(text) {
    if (!/^[\x20-\x7e]{1,2048}$/.test(text)) throw new Error('expected a small printable test fixture');
    const value = async () => {
        const field = (await screen()).find(node => node.class === 'android.widget.EditText' && node['package'] === app);
        if (!field) throw new Error('the owned app no longer shows its editable field');
        return field.text;
    };
    let at = await value();
    if (['粘贴 AI 返回的 JSON','实验表 JSON'].includes(at)) at='';
    if (at && !text.startsWith(at)) throw new Error('the test field was not initially empty');
    for (let rounds=0; at!==text && rounds<text.length+2; rounds++) {
        const before=at, target=text.slice(0, at.length + 6);
        adb('shell','input','text',quote(target.slice(at.length)));
        // No re-injection until the UI has settled. A partial matching prefix is resumed, never duplicated.
        for (let attempt=0;attempt<8;attempt++) {
            await sleep(240);
            at=await value();
            if (!target.startsWith(at) || !at.startsWith(before)) throw new Error(`IME changed the fixture at character ${before.length} instead of appending it`);
            if (at===target) break;
        }
        if (at===before) throw new Error(`IME made no input progress after ${at.length} characters`);
    }
    if (at!==text) throw new Error('the full lab fixture did not reach the actual UI');
}
const dismissKeyboard = () => {
    // Keep the IME dump on the device. Large replies can disconnect the emulator transport.
    const input = adb('shell', 'dumpsys input_method | grep -Eo "(mInputShown|isInputViewShown)=(true|false)"');
    // The IME service can retain mIsInputViewShown=true after it lost its target.
    // InputMethodManager's mInputShown is the actual display request; sending
    // Back for that stale service flag would dismiss a sheet or the whole app.
    const requested = /\bmInputShown=(true|false)\b/.exec(input);
    const shown = requested ? requested[1] === 'true' : /\bisInputViewShown=true\b/.test(input);
    if (shown) adb('shell', 'input', 'keyevent', '4');
};
async function fillField(label, value, step) {
    await scrollTap(node => (node.class === 'android.widget.EditText' && node.words.includes(label)) || node['content-desc'] === label, step);
    adb('shell', 'input', 'keyevent', '123', ...Array(140).fill('67'));
    await type(value, step);
    dismissKeyboard();
    await find(node => node.class === 'android.widget.EditText' && node.text === value, `${step}: the entered value remains`);
}
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
const startLink = path => adb('shell', 'am', 'start', '-W', '-n', `${app}/cn.studev.MainActivity`, '-a', 'android.intent.action.VIEW', '-d', quote(origin + path));
async function link(path, step) {
    startLink(path);
    await sleep(900);
    alive(step);
}
async function chooseClass() {
    await link('/', 'open the personal timetable before checking the saved class');
    await find(node => node.text === '周', 'open the week before selecting a class');
    if ((await screen()).some(node => ['选择班级', '导入课表', '手动添加课程', '添加课程'].includes(node.text))) throw new Error('unrequested setup actions above the week');
    await tap('日程管理', 'one schedule entry, with or without a class');
    if ((await screen()).some(node => node.text.includes('B240402'))) {
        adb('shell', 'input', 'keyevent', '4');
        return;
    }
    await tap('班级', 'open the optional class picker');
    await tap(node => node.class === 'android.widget.EditText', 'the class picker');
    await type('B240402', 'search a class');
    await find(node => node.class === 'android.widget.EditText' && node.text === 'B240402', 'the picker received the exact class code');
    await tap(node => node.class !== 'android.widget.EditText' && node.text === 'B240402', 'choose the exact B240402 result');
    await link('/', 'return to the native personal schedule');
    await tap('日程管理', 'verify the selected class before any reinstall');
    await find(node => node.text.includes('B240402'), 'the class has actually been selected');
    adb('shell', 'input', 'keyevent', '4');
}
async function examHistory() {
    await link('/?scale=exam', 'open the personal exam arrangements');
    // The latest version can be expanded into a long list of changes. Keep its
    // small header in view between swipes rather than jumping into that list.
    await scrollFind(node => node.text.startsWith(examImpact), 'the released class impact is reported', 26, 1, .24);
    await scrollTap(node => node.text.includes('首次记录'), 'open the original exam baseline');
    await capture('exam-unaffected-baseline');
    await link(`/?who=${encodeURIComponent(`class:${affectedExam.class}`)}&scale=exam`, 'open the actual affected class exams');
    const version = examIndex.history.find(item => item.id === affectedExam.version);
    const date = version.published.slice(0, 10);
    const said = `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;
    await scrollTap(node => node.text === said + ' 官方发布', 'select a real exam update affecting this class');
    await scrollFind(node => node.text.includes(affectedExam.course.name), 'the affected course is named');
    const sitting = affectedExam.after?.[0] ?? affectedExam.before?.[0];
    await scrollFind(node => node.text.includes(sitting.date) && node.text.includes(sitting.start), 'the actual added or previous sitting is explained');
    await scrollFind(`学校发布的文件 · ${version.files.length} 份`, 'the selected version shows its files directly');
    await scrollFind(node => node.text.includes(version.files[0].file.replace(/^\d{4}-\d{2}-\d{2}-/, '')), 'the original official filename is visible');
    await scrollFind(node => node.words.includes('官方公告：'), 'the announcement remains directly accessible');
    await scrollFind(node => node.words.includes('官方附件：'), 'the official workbook remains directly accessible');
    await capture('exam-affected-official-sources');
    await healthy('real exam versions, baseline, class impact and official source links');
    await link('/', 'return to the personal timetable after exam acceptance');
}
async function searchNavigation() {
    for (const [query, title] of [['B240402', 'B240402'], [navigationMeeting.teachers[0].name, `${navigationMeeting.teachers[0].name} 老师`]]) {
        await link('/search/?' + new URLSearchParams({ q: query, scope: 'academic' }), 'search a real class or teacher');
        await tap(node => node.class !== 'android.widget.EditText' && node.text === query, 'open the real campus entity inside Android', 45);
        await find(title, 'the native timetable retains the selected entity');
    }
    await link('/search/?' + new URLSearchParams({ q: navigationMeeting.course.code, scope: 'academic' }), 'search a real course');
    const course = navigationMeeting.course.name.replace(/[（(].*?[)）]/g, '').trim();
    await tap(node => node.class !== 'android.widget.EditText' && node.text === course, 'open native course details', 45);
    await tap('这门课的全部时段', 'open the native course timetable');
    await find(course, 'the course remains inside Android');
    const examCourse = navigationExam.course.name.replace(/[（(].*?[)）]/g, '').trim();
    await link('/search/?' + new URLSearchParams({ q: `${examCourse} 考试 ${navigationExam.date}`, scope: 'academic' }), 'search a real exam');
    await tap(`${examCourse} 考试`, 'open the real exam result', 45);
    await find(examCourse, 'the exam opens its course inside Android');
    await find(node => node.text.includes(navigationExam.start) && node.text.includes(navigationExam.end), 'the exam link retains the actual day and time');
    await capture('native-entity-search-navigation');
    await healthy('class, teacher, course and exam results remain inside Android');
    await link('/', 'return to the personal timetable after entity navigation');
}
async function search101() {
    await link('/search/?q=101', 'search 101');
    await find(node => /条结果/.test(node.text), 'search results (the search kernel)', 45);
    await find('教1-101', 'a real classroom result', 30);
    dismissKeyboard();
    await healthy('real search results, without a data or network error');
    await capture('search-results');
}
async function knowledgeLinks() {
    await link(`/knowledge/?course=${encodeURIComponent(course.id)}&topic=${encodeURIComponent(topic.id)}`, 'a knowledge topic');
    await find(topic.title, 'the topic explanation', 30);
    // A re-read must remain on the same topic, with no render-triggered navigation.
    for (let i = 0; i < 3; i++) { await sleep(500); if (!(await screen()).some(node => node.text === topic.title)) throw new Error('knowledge topic changed without input'); }
    await scrollTap(node => node['resource-id'] === `knowledge-reference:${reference.material}#${reference.anchor}`, 'follow the exact topic reference into its actual material');
    await find(reference.heading, 'the exact passage named by the backlink', 30);
    await scrollTap(backlink, 'follow the material knowledge chip back to the topic');
    await find(topic.title, 'the exact topic reached from its material backlink', 30);
    await link(`/knowledge/?course=${encodeURIComponent(course.id)}&material=${encodeURIComponent(reference.material)}#${encodeURIComponent(reference.anchor)}`, 'the same material anchor as a cold deep link');
    await find(reference.heading, 'the exact passage reopened by its URL', 30);
    await healthy('topic/reference/material/backlink and anchored deep link');
    adb('shell', 'input', 'keyevent', '4');
    await find(course.name, 'back to the course outline');
    if ((await screen()).some(node => node.text === '目录 ▾')) throw new Error('the course homepage repeats its own outline button');
    adb('shell', 'input', 'keyevent', '4');
    await find('搜索课程、代码或章节', 'back to the course list');
    await find(node => node.class === 'android.widget.EditText', 'the course-list search field');
}
async function referenceGroups() {
    const military = knowledge.topics.find(topic => topic.id === '军事理论/现代国防观');
    if (!military) throw new Error('the released knowledge has no military-theory reference case');
    const grouped = Map.groupBy(military.references, reference => reference.material);
    const [material, refs] = [...grouped].sort((a, b) => b[1].length - a[1].length)[0];
    const identity = ref => `knowledge-reference:${material}#${ref.anchor}`;
    const fourth = node => node['resource-id'] === identity(refs[3]);
    const groupToggle = label => (node, nodes) => {
        if (node.text !== label) return false;
        const nextReference = nodes.slice(nodes.indexOf(node) + 1).find(row => row['resource-id']?.startsWith('knowledge-reference:'));
        return nextReference?.['resource-id'] === identity(refs[0]);
    };
    const collapsed = groupToggle(`展开全部 ${refs.length} 处`);
    const expanded = groupToggle('收起');
    await link(`/knowledge/?course=${encodeURIComponent('军事理论')}&topic=${encodeURIComponent(military.id)}`, 'a topic with many references');
    await scrollFind(collapsed, 'the long reference group starts collapsed', 24, 1, .24);
    if ((await screen()).some(fourth)) throw new Error('the collapsed reference group exposes more than three references');
    await scrollTap(collapsed, 'expand the complete reference group', 24, 1, .24);
    await find(expanded, 'the selected material’s reference group is expanded');
    // Short drags keep the first newly revealed row between sampled viewports.
    await scrollFind(fourth, 'the fourth exact reference appears after expansion', 18, 1, .12);
    await scrollTap(expanded, 'collapse the complete reference group', 18, -1, .12);
    await find(collapsed, 'the selected material’s reference group can be expanded again');
    await capture('knowledge-reference-group');
    await link(`/knowledge/?course=${encodeURIComponent('体育理论')}`, 'a course homepage that is already an outline');
    await find('体育理论', 'the physical-education course homepage');
    if ((await screen()).some(node => node.text === '目录 ▾')) throw new Error('the course homepage offers a redundant outline menu');
    await healthy('large reference groups and the course homepage');
}
async function pickFilter(label, value) {
    // Android can put the field name on a child of the clickable button.
    const field = (node, nodes) => node['content-desc'] === label
        && nodes.some(control => control.clickable === 'true' && control.enabled === 'true' && contains(control, node));
    await tap(field, `open the ${label} dropdown`);
    await tap(value, `choose ${value} in the ${label} filter`);
}
async function knowledgeFilters() {
    await link('/knowledge/', 'the compact knowledge catalog');
    const scope = '2024级 · 计算机科学与技术';
    await find(scope, 'the inherited knowledge scope');
    if ((await screen()).some(node => node.text === '入学年份')) throw new Error('the knowledge homepage exposes advanced filter fields');
    await tap('筛选', 'open the knowledge filter sheet');
    for (const label of ['入学年份', '专业', '学年', '课程类别', '修读要求']) await find(label, `the ${label} filter belongs to the sheet`);
    await pickFilter('学年', '大四');
    await capture('knowledge-filter-sheet');
    await tap('取消', 'cancel draft knowledge filters');
    await find(scope, 'cancelling retains the inherited knowledge scope');
    if ((await screen()).some(node => /项筛选$/.test(node.text))) throw new Error('cancelling draft filters applied them');
    await tap('筛选', 'reopen knowledge filters');
    await pickFilter('学年', '大二');
    await tap('应用筛选', 'apply knowledge filter choices together');
    await find('1 项筛选', 'the applied filter appears in the compact scope summary');
    await tap('筛选', 'open the applied knowledge filters');
    await tap('重置', 'reset only the draft to the personal scope');
    await tap('应用筛选', 'apply the reset personal knowledge scope');
    await find(scope, 'reset restores the inherited knowledge scope');
    if ((await screen()).some(node => /项筛选$/.test(node.text))) throw new Error('reset retains advanced filters');
    await healthy('knowledge filter sheet cancel, apply and reset');
    await capture('knowledge-catalog');
    await tap('课程关系', 'show course relationships in the same knowledge view');
    await find('查看课程', 'the graph has its own course selector');
    await capture('knowledge-relations');
    await tap('课程目录', 'return to the knowledge catalog');
    await find(scope, 'switching views retains the same knowledge scope');
}
async function managedCourses() {
    await link('/', 'open the personal timetable');
    await tap('个人中心', 'the labeled personal entry');
    await tap('日程管理', 'open schedule from the profile');
    await tap('课程', 'one list for public and personal courses');
    await tap('提前结课', 'the last lesson belongs to courses');
    await find(node => node.text.includes('最后一次课'), 'explain the effect of the last lesson');
    await tap('返回', 'back to the course list');
    await tap(node => node.class === 'android.widget.EditText', 'the personal course search');
    await type(managedCourse.course.code, 'find the actual teaching class');
    dismissKeyboard();
    await tap(managedName, 'open the actual course details');
    await find('上课安排', 'the course details contain its arrangements');
    await scrollTap('编辑名称', 'open personal course-name editing');
    await fillField('课表中的名称', 'SmokeRenamed', 'rename the public course for this person');
    await capture('course-name-edit');
    await scrollTap('保存名称', 'save the personal course name');
    await find('SmokeRenamed', 'the course details show the saved personal name');
    await scrollTap('编辑名称', 'reopen personal name editing');
    await scrollTap('恢复原名', 'restore the published course name');
    await scrollTap('隐藏这门课', 'hide the public teaching class');
    await tap('已隐藏', 'show hidden courses only');
    await tap(managedName, 'hidden courses retain their details');
    if ((await screen()).some(n => n.text === '相关实验')) throw new Error('unconfirmed lab in personal course');
    await scrollTap('恢复到课表', 'restore the hidden public course');
    await tap('添加课程', 'choose how to add a course');
    await tap('手动添加课程', 'add a personal course through the same manager');
    await fillField('课程名称', 'SmokeCourse', 'name a personal course');
    await fillField('地点', 'SmokeRoom', 'set its place');
    await fillField('教师', 'SmokeTeacher', 'set its teacher');
    await capture('custom-course-form');
    await scrollTap('添加课程', 'save the personal course');
    await find('已显示', 'return to visible courses after saving');
    await scrollTap('SmokeCourse', 'open the new course details');
    await find('SmokeTeacher', 'the personal teacher is visible in details');
    await scrollFind(node => node.text.includes('SmokeRoom'), 'the personal place is visible in details');
    await scrollTap('编辑课程', 'edit the same personal course');
    await fillField('课程名称', 'SmokeEdited', 'edit its name without replacing the course identity');
    await fillField('地点', 'SmokeRoom2', 'edit its place');
    await scrollTap('保存修改', 'save the same personal course');
    await find('SmokeEdited', 'the original detail now shows the edited course');
    await scrollFind(node => node.text.includes('SmokeRoom2'), 'the edited arrangement is shown');
    await scrollTap('删除自定义课程', 'remove the personal course from this isolated test instance');
    if ((await screen()).some(node => node.text === 'SmokeEdited')) throw new Error('the removed course remains in the course list');
    await healthy('public course rename/hide/restore, independent labs and personal course create/edit/delete');
    await capture('managed-courses');
    adb('shell', 'input', 'keyevent', '4');
    await find('导入课表', 'back from courses to schedule');
    await tap('导入实验表', 'the experiments belong to the same schedule menu');
    await find('复制提示词', 'lab transcription prompt');
    await find('预览实验表', 'confirming a personal lab is a distinct action');
    await capture('lab-import');
    await tap(node => node.class === 'android.widget.EditText', 'the lab JSON field');
    const sheet = { term: release.teaching, issues: [], rows: [
        { course: 'Cloud', project: 'LabSession', week: 3, weekday: 4, periods: [6, 7], location: 'Room401' }
    ] };
    const sheetText = JSON.stringify(sheet);
    await enterCheckedJson(sheetText);
    await find(node => node.class === 'android.widget.EditText' && node.text === sheetText, 'complete lab JSON is visible before preview');
    await healthy('input a dated lab using the semester bell times');
    dismissKeyboard();
    await scrollTap('预览实验表', 'preview a single experiment');
    await find(node => node.words.includes('Room401') && node.words.includes('13:45'), 'semester periods resolve to the actual room and start');
    await capture('lab-preview');
    await tap('确认导入', 'accept the lab');
    await tap('个人中心', 'reopen after confirmation');
    await tap('日程管理', 'manage the imported schedule');
    await tap('导入实验表', 'verify persisted sessions');
    await scrollFind('Cloud', 'persisted lab attendance controls');
    adb('shell', 'input', 'keyevent', '4');
    await find('导入课表', 'back from experiments to the schedule');
    adb('shell', 'input', 'keyevent', '4');
    await find('日程管理', 'back from schedule to the personal home');
    adb('shell', 'input', 'keyevent', '4');
    await find('世界', 'back from the personal home to the campus entries');
}
async function mapFloors() {
    await tap('世界', 'the world tab', 30);
    await find(opening.names[0], `the projected ${opening.names[0]} building label`, 30);
    await healthy('the native map opens first with real building labels');
    await tap('视图', 'open map views');
    await find('三维地图', 'the current 3D map');
    await find('方块世界', 'the experimental block view is optional');
    await find(node => node.text.includes('实验功能'), 'the experimental status is visible');
    adb('shell', 'input', 'keyevent', '4');
    await find('视图', 'back to the native map');
    await capture('map-campus');
    await link(`/map/?place=${encodeURIComponent(opening.id)}&f=${floors[0]}`, 'unfold the configured opening building');
    await find(`${opening.names[0]} ${floors[0]} 层`, 'the selected building and its actual first floor', 30);
    const width = Math.max(...(await screen()).map(item => item.right));
    await tap(node => node.text === String(floors[1]) && node.x > width * .8, 'change the visible map floor');
    await find(`${opening.names[0]} ${floors[1]} 层`, 'the second floor replaces the first');
    await link(`/map/?place=${encodeURIComponent(destination.id)}`, 'open a real classroom in its floor model');
    await find('教1-101', 'the selected room title', 30);
    await find(node => node.text.startsWith(`教1 ${destination.floor} 层`), 'the room belongs to its released building/floor');
    // This short number is the projected room label; the information sheet says 教1-101 instead.
    await find(destination.names[0], 'the selected room label is drawn over its floor', 30);
    await healthy('the building, floor and room scene');
    await capture('map-room');
}
async function routeDetails() {
    const path = (from, to, mode = 'walk') => `/map/?from=${encodeURIComponent(from)}&nav=${encodeURIComponent(to)}${mode === 'bike' ? '&mode=bike' : ''}`;
    for (const [from, to, name] of [['仙林/教1-102', '仙林/教1-101', 'same-floor'], ['仙林/教1-101', '仙林/教1-201', 'same-building']]) {
        await link(path(from, to), `open the ${name} navigation link with both endpoints`);
        const room = to.slice(to.indexOf('/') + 1);
        // With indoor doors in the graph the app walks the corridor; without them it names the shared building.
        const shared = await find(node => node.text === '同在教1' || node.text === '经教1', 'the same building is presented as indoor movement', 30);
        if (shared.text === '同在教1') {
            if ((await screen()).some(node => /^\d+(?:\.\d+)?\s*(?:米|公里)$/.test(node.text) || node.text === '开始导航')) throw new Error('indoor-only directions invented a road distance or trip');
            await find(node => node.text.startsWith('目的地：') && node.text.includes(room), 'the requested room remains the destination');
        } else {
            await find(room, 'the indoor route ends at the requested room');
            const length = await find(node => /^\d+(?:\.\d+)?\s*(?:米|公里)$/.test(node.text), 'the indoor route has a measured length');
            const metres = parseFloat(length.text) * (length.text.endsWith('公里') ? 1000 : 1);
            if (!(metres > 0 && metres <= 300)) throw new Error(`an indoor route of ${length.text} left the building`);
        }
        await capture(`map-route-${name}`);
    }
    await link(path('仙林/教1-101', '仙林/教1-101'), 'open the same-room navigation link with both endpoints');
    await find('起点和终点相同', 'the exact same room needs no journey');
    await find('1 层 · 教1-101', 'the position names the actual floor and room');
    await find('查看楼层', 'the floor remains accessible without a journey');
    if ((await screen()).some(node => /^(?:同在|经教|\d+(?:\.\d+)?\s*(?:米|公里|分钟)|开始导航)/.test(node.text))) throw new Error('the same location must not become a route');
    await capture('map-route-same-room');
    // A new place link must dismiss a previous plan in the same activity.
    await unknownRoomDay();
    await link(path('仙林/教1-101', '仙林/教1/2'), 'navigate to an actual floor entity');
    if ((await find(node => node.text === '同在教1' || node.text === '经教1', 'a floor shares the real building access')).text === '同在教1') {
        await tap('查看楼层', 'open the actual requested floor');
        await find('教1 2 层', 'the floor link opens floor 2 instead of a guessed free floor');
    }
    await capture('map-route-floor');
    await link(path('仙林/不存在的起点', '仙林/教1-101'), 'open an invalid explicit origin');
    await find('没有找到出发地。', 'an invalid explicit origin does not silently become GPS');
    await link(path('仙林/教1-101', '仙林/教2-101', 'bike'), 'open a cross-building cycling route');
    await find('先到教2入口', 'the measured road leg ends at the building entrance', 30);
    if ((await screen()).some(node => node.text === '避开楼梯')) throw new Error('a cycling link was changed back to walking');
    await find(node => node.text.includes('进入教2后') && node.text.includes('教2-101'), 'the room position follows the entrance');
    await find(node => /^(?:不到 1|\d+(?:\.\d+)?) 分钟$/.test(node.text), 'a computed road travel time', 30);
    await find(node => /^\d+(?:\.\d+)?\s*(?:米|公里)$/.test(node.text) && parseFloat(node.text) > 0, 'a positive measured cross-building road distance');
    await find('开始导航', 'the route is ready to navigate');
    await healthy('a computed route with both endpoints, length and duration');
    await capture('map-route');
    await tap('路线详情', 'the route maneuvers');
    await find('教1-101 → 教2-101', 'route details preserve both requested room endpoints');
    await find(node => /到达|沿|进入|离开|转|前行/.test(node.text) && node.text !== '教1-101 → 教2-101', 'real maneuver instructions');
    await healthy('the route detail instructions');
    await capture('map-route-details');
    adb('shell', 'input', 'keyevent', '4');
    await tap('关闭路线规划', 'close the completed route preview');
}
async function entryLinks() {
    for (const path of ['/ai/', '/knowledge/', '/account/', '/login/']) {
        const handlers = adb('shell', 'cmd', 'package', 'query-activities', '--brief', '-a', 'android.intent.action.VIEW', '-c', 'android.intent.category.BROWSABLE', '-d', quote(origin + path));
        if (!handlers.includes(`${app}/`)) throw new Error(`the native entry is not registered: ${path}`);
    }
    for (const path of ['/forms/', '/members/', '/club/']) {
        const handlers = adb('shell', 'cmd', 'package', 'query-activities', '--brief', '-a', 'android.intent.action.VIEW', '-c', 'android.intent.category.BROWSABLE', '-d', quote(origin + path));
        if (handlers.includes(`${app}/`)) throw new Error(`an unsupported site page was captured by the native app: ${path}`);
    }
    await link('/ai/', 'open the AI shared address');
    await find('问点什么', 'the AI address reaches the native composer');
    await capture('entry-ai');
    await link('/knowledge/', 'open the knowledge shared address');
    await find('知识', 'the knowledge page');
    await find('课程目录', 'the native knowledge directory');
    await capture('entry-knowledge');
    await link('/account/', 'open the account shared address');
    await find('登录 StuDev', 'the account link reaches native sign-in');
    await link('/login/', 'open the canonical native sign-in address');
    await find('登录 StuDev', 'the native sign-in address opens the account layer');
    await capture('entry-account');
    await healthy('shared addresses select their native screens and preserve site-only boundaries');
    await tap('返回', 'leave sign-in after entry acceptance');
}
async function unknownRoomDay() {
    const index = JSON.parse(readFileSync(join(data, 'rooms/index.json'), 'utf8'));
    const outside = new Date(`${index.weeks.at(-1).end}T12:00:00Z`);
    outside.setUTCFullYear(outside.getUTCFullYear() + 1);
    const date = outside.toISOString().slice(0, 10);
    if (existsSync(join(data, `rooms/${index.term}/${date}.json`))) throw new Error('the unknown-day case is covered by the actual release');
    const building = start.id.slice(0, start.id.lastIndexOf('-'));
    await link(`/map/?place=${encodeURIComponent(building)}&f=1&t=${date}T12:00`, 'a building outside the released teaching dates');
    await find(worldCopy.roomDayUnknown, 'missing building occupancy is explicitly unknown', 30);
    if ((await screen()).some(node => node.text === '起点和终点相同' || node.text === '开始导航')) throw new Error('a new place kept the previous plan open');
    if ((await screen()).some(node => /间空闲|这一层此刻没有空教室/.test(node.text))) throw new Error('unknown building occupancy is presented as zero available rooms');
    await capture('map-unknown-day');
    await link(`/map/?place=${encodeURIComponent(start.id)}&t=${date}T12:00`, 'a room outside the released teaching dates');
    await find(worldCopy.roomDayUnknown, 'missing room occupancy is explicitly unknown', 30);
    if ((await screen()).some(node => /^(?:空闲|上课中|有人用|今天没有排课)/.test(node.text))) throw new Error('a room without data must not claim an occupancy state');
    await link(`/map/?place=${encodeURIComponent(opening.id)}&f=${floors[0]}`, 'return to the released current-day occupancy');
    await find(node => /\d+\s*\/\s*\d+ 间空闲/.test(node.text), 'known occupancy returns after the unknown date', 30);
    await healthy('unknown room-day data stays distinct from zero availability');
}
async function conversationWelcome() {
    await tap('AI', 'the AI board');
    const opening = await find(node => node.text === '有什么可以帮你？' || node['content-desc'] === '新对话', 'an empty board or a retained conversation');
    if (opening['content-desc'] === '新对话') await tap(node => node['content-desc'] === '新对话', 'open an empty board without removing the retained conversation');
    await find('有什么可以帮你？', 'the empty conversation board');
    await find('StuDev AI', 'the empty conversation uses the full product name');
    await find('问点什么', 'the AI composer');
    const model = node => node['content-desc'] === '选择模型';
    const { freeService } = JSON.parse(readFileSync(join(root, 'server/contract/assistant.json'), 'utf8'));
    const trigger = await find(model, 'the single model selector');
    await find(node => node.text === freeService.modelName && contains(trigger, node), 'the current model in the composer');
    if ((await screen()).some(node => node.text === freeService.providerName || node.words.includes('添加或管理模型')))
        throw new Error('the model provider and management action belong in the picker');
    const greeting = (await screen());
    if (greeting.filter(node => node.text === 'AI').length !== 1) throw new Error('the blank conversation repeats the bottom navigation label');
    await capture('ai-welcome');
    await tap(model, 'open the model picker');
    await find(freeService.providerName, 'the provider accompanies its model in the picker');
    await find('添加或管理模型', 'management is reachable from the picker');
    await capture('ai-model-picker');
    await tap('添加或管理模型', 'manage providers without changing the model');
    await find('模型服务', 'the model services sheet opens');
    await capture('ai-model-services');
    await tap('返回', 'return to chat without credentials');
    await find(model, 'return to the model selector');
    await tap('找空教室', 'draft a real classroom question');
    await find(node => node.class === 'android.widget.EditText' && node.text === '今天下午哪里有空教室？', 'the suggestion is editable before sending');
    adb('shell', 'input', 'keyevent', '4');
    await healthy('the AI entry, without sending a prompt');
}
async function shareAcceptance() {
    await tap('个人中心', 'open the first-level personal menu');
    await scrollFind('分享 StuDev', 'sharing is available in the first-level menu', 8, 1, .28);
    await scrollTap('关于 StuDev', 'open about from the first-level menu');
    await find('产品介绍', 'the product introduction');
    await find('隐私政策', 'privacy is available in About');
    if ((await screen()).some(node => ['分享 StuDev', '意见反馈'].includes(node.text))) throw new Error('About duplicates first-level actions');
    await capture('help-back');
    await tap('返回', 'return beside the Help page title');
    await scrollFind('分享 StuDev', 'the back arrow restores the personal menu', 8, 1, .28);
    adb('shell', 'input', 'keyevent', '4');
}
async function personalViews() {
    await conversationWelcome();
    await tap('日程', 'back to the timetable');
    await tap('个人中心', 'the labeled personal profile button');
    await find('日程管理', 'the personal settings home');
    await tap('外观', 'edit the primary navigation');
    await tap('搜索下移', 'move search below knowledge');
    await find(node => node['content-desc'] === '搜索上移' && node.enabled === 'true', 'moving a tab updates its available moves');
    await capture('custom-navigation');
    await scrollTap('恢复默认导航', 'restore all the default entries');
    await tap('返回', 'return from appearance to profile');
    await tap('日程管理', 'open schedule from profile');
    await find(node => node.text.includes('B240402'), 'the selected class is retained');
    await tap('导入考表', 'open exam import');
    await find(node => node.text.includes(guide.exams[0]), 'exam import explains where to get the file');
    await tap('返回', 'back to the schedule');
    await find('导入课表', 'the timetable is in the same menu');
    await tap('返回', 'back to profile');
    await scrollTap('检查更新', 'check for updates');
    const answers = ['已是最新', '校园数据已更新', '暂时连不上', '新数据暂时无法读取'];
    await find(node => answers.includes(node.text), 'the update check answers over 我');
    await tap(node => node.text === '好' || node.text === '稍后', 'close the update answer');
    await scrollTap('关于 StuDev', 'open About from the profile');
    // A fresh install already on the published snapshot has no separate update manifest.
    await find(node => node.text.includes(`App ${product.version} · 数据 ${release.version}`), 'the installed app and expected campus data versions');
    await healthy('personal settings show the selected class, account and released version');
    await capture('personal-settings');
    adb('shell', 'input', 'keyevent', '4');
    await find('日程管理', 'back from about to the personal home');
    await scrollFind('意见反馈 · 提供校园资料', 'one collection entry explains both kinds of contribution');
    await scrollFind('收集', 'collections have a visible browser entry');
    await scrollFind('学生发展中心', 'the club is available to guests');
    if ((await screen()).some(node => node.text === '成员')) throw new Error('members must be hidden for guests');
    await capture('collaboration-browser-entries');
    adb('shell', 'input', 'keyevent', '4');
    await find('日程', 'return from personal settings');
}

async function aiTrace() {
    // This emulator alone owns the test app's records; the connected physical phone is never selected here.
    if (!/^emulator-\d+$/.test(serial)) throw new Error('AI fixture seeding requires the owned test emulator');
    const messages = JSON.parse(readFileSync(join(root, 'scripts/smoke/fixtures/ai-tcp.json'), 'utf8'));
    const nodes = [], chosen = {};
    let parent = '';
    messages.forEach((message, index) => {
        const id = `ai-replay-message-${index}`;
        nodes.push({ id, parent, message }); chosen[parent] = id; parent = id;
    });
    const kept = { current: 'ai-replay', chats: [{ id: 'ai-replay', title: '', updated: Date.now(), thread: { nodes, chosen } }] };
    const escapeXml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
    const local = join(evidence, 'ai_chat.xml');
    writeFileSync(local, `<?xml version="1.0" encoding="utf-8" standalone="yes"?><map><string name="chats">${escapeXml(JSON.stringify(kept))}</string></map>`);
    adb('shell', 'am', 'force-stop', app);
    await asRoot();
    const owner = adb('shell', 'stat', '-c', '%u:%g', `/data/user/0/${app}`).trim();
    if (!/^\d+:\d+$/.test(owner)) throw new Error('the test application has no valid data owner');
    const incoming = `/data/local/tmp/studev-${app}-ai_chat.xml`;
    const directory = `/data/user/0/${app}/shared_prefs`;
    adb('push', local, incoming);
    adb('shell', 'mkdir', '-p', directory);
    adb('shell', 'cp', incoming, `${directory}/ai_chat.xml`);
    adb('shell', 'chown', owner, directory, `${directory}/ai_chat.xml`);
    adb('shell', 'chmod', '660', `${directory}/ai_chat.xml`);
    adb('shell', 'restorecon', '-R', directory);
    adb('shell', 'rm', incoming);
    adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
    await find('日程管理', 'the schedule has finished opening after the cold start');
    await tap('AI', 'open the saved real AI conversation');
    await tap('对话列表', 'open the searchable conversation drawer');
    await find('搜索对话', 'the drawer search');
    await capture('ai-history');
    await tap(messages[0].content, 'open the real recorded conversation from history');
    const summaryId = 'ai-steps:ai-replay-message-0';
    await scrollTap(node => node['resource-id'] === summaryId, 'expand the recorded AI calls', 15, -1);
    const calls = messages.flatMap(message => message.tool_calls || []);
    const read = calls.find(call => call.function.name === 'read');
    if (!read) throw new Error('the recorded conversation contains no original-text read');
    for (const call of calls) await scrollFind(node => node['resource-id'] === `ai-call:${call.id}`, `the preserved ${call.function.name} call ${call.id}`, 15);
    await scrollTap(node => node['resource-id'] === `ai-call:${read.id}`, 'inspect an original-text read', 15, -1);
    const expected = JSON.parse(read.function.arguments).id;
    await find(node => node['resource-id'] === 'ai-call-arguments' && node.text.includes(expected), 'raw AI call arguments');
    await find(node => node['resource-id'] === 'ai-call-result' && node.text.includes('TCP'), 'the actual TCP call result');
    await healthy('real AI call details render without sending another prompt');
    await capture('ai-call-details');
    adb('shell', 'input', 'keyevent', '4');
    await scrollTap(node => node['resource-id'] === summaryId, 'collapse the recorded AI calls', 15, -1);
    await scrollTap(node => node['resource-id'] === 'ai-resources:ai-replay-message-0', 'open the compact reference list', 18, 1);
    await capture('ai-references');
    alive('the saved AI call record remains inspectable and can be collapsed');
}

try {
await device();
if (conversations) {
    adb('install', '-r', apk);
    adb('shell', 'pm', 'clear', app);
    await seedRelease();
    adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
    await sleep(3000);
    await conversationWelcome();
    await shareAcceptance();
    await aiTrace();
    console.log(`Android conversation and sharing acceptance passed: ${evidence}`);
} else if (entriesOnly) {
    console.log(`installing ${apk} for shared-address acceptance on ${serial}`);
    adb('install', '-r', apk);
    adb('logcat', '-c');
    adb('shell', 'am', 'force-stop', app);
    await seedRelease();
    adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
    await chooseClass();
    await find('周', 'the native timetable is ready before testing shared addresses', 45);
    await entryLinks();
    console.log(`Android native shared-address acceptance passed: ${evidence}`);
} else if (routesOnly) {
    await routeDetails();
    console.log(`Android room/building/road routing acceptance passed: ${evidence}`);
} else if (personalOnly) {
    for (let layer = 0; layer < 2; layer++) {
        const nodes = (await screen());
        if (!nodes.some(node => node.text === '外观' || node.text === '检查更新')) break;
        adb('shell', 'input', 'keyevent', '4');
        await sleep(900);
    }
    await personalViews();
    await aiTrace();
    console.log(`Android personal and AI trace acceptance passed: ${evidence}`);
} else {
if (resume) {
    const expected = /versionCode='(\d+)'/.exec(badging)?.[1];
    const installedVersion = /versionCode=(\d+)/.exec(adb('shell', 'dumpsys', 'package', app))?.[1];
    if (!expected || installedVersion !== expected) throw new Error('resume requires the same installed application version');
    await seedRelease();
    adb('shell', 'am', 'force-stop', app);
    adb('logcat', '-b', 'crash', '-c');
    adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
    await sleep(3000);
    console.log(`resuming the remaining acceptance flow of ${app} ${expected} on ${serial}`);
} else {
const installed = adb('shell', 'pm', 'list', 'packages', app).split(/\r?\n/).includes(`package:${app}`);
console.log(`installing ${apk} on ${serial}`);
adb('install', '-r', apk);
adb('logcat', '-c');
adb('shell', 'am', 'force-stop', app);
await seedRelease();
adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
await sleep(4000);
alive(installed ? 'open the upgraded app with its previous data' : 'open the app');
await chooseClass();
await search101();
await knowledgeLinks();
// Installing the same signed artifact preserves the class and already-read release shards.
adb('install', '-r', apk);
adb('shell', 'am', 'force-stop', app);
adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
await sleep(2000);
await tap('日程管理', 'inspect saved class after reinstall');
await find(node => node.text.includes('B240402'), 'reinstall retained the selected class');
adb('shell', 'input', 'keyevent', '4');
await search101();
alive('search after a cache-preserving signed reinstall');

// Only the selected emulator is reset for the independent first-run exercise.
adb('shell', 'pm', 'clear', app);
adb('logcat', '-c');
await seedRelease();
adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1');
await sleep(4000);
}
await chooseClass();
for (const [scale, name] of [['天', 'day'], ['周', 'week'], ['学期', 'term'], ['考试', 'exams'], ['待办', 'tasks']]) {
    await tap(scale, `the ${scale} view`);
    await capture(`timetable-${name}`);
}
await tap('学期', 'open the academic year calendar');
await chooseSemester('第一学期', 'open the published first term');
await scrollTap(node => node.text.includes('算法与数据结构设计') || node.words.includes('算法与数据结构设计'), 'open the real practice course details');
await find('无固定课时', 'practice notes match the term');
await find(node => node['content-desc'] === '陈兴国 的课表', 'the practice teacher links to a timetable');
await capture('practice-detail');
await tap('不上这门课', 'hide an off-grid practice');
await scrollTap('已隐藏 1 门', 'show hidden practice courses');
await scrollTap(node => node.words.includes('算法与数据结构设计'), 'open a hidden practice course');
await tap('恢复这门课', 'restore the practice course');
await find(node => node.text.startsWith('第一学期'), 'return from practice details');
await capture('timetable-first-term');
await chooseSemester('第二学期', 'open the published second term');
const firstDay = node => node['content-desc']?.startsWith('2月22日');
const anchor = await find(firstDay, 'locate the first day of spring');
await tap('排早锻炼', 'plan on the existing spring calendar without a notice');
const planning = await find(node => firstDay(node) && node.words.includes('点一下排上'), 'the first day is selectable');
if (anchor.bounds !== planning.bounds) throw new Error('the calendar moved while planning');
await tap(firstDay, 'schedule the first morning');
await find('已排 1', 'only the new plan changes');
await capture('timetable-run');
await tap('完成', 'return to the same calendar');
await find(node => firstDay(node) && node.words.includes('早锻炼'), 'the planned morning remains on the calendar');
await tap('周', 'open the planned morning in the spring week');
const firstMorning = node => node['content-desc']?.startsWith('2027-02-22，') && node.words.includes('早锻炼');
await find(firstMorning, 'the short event keeps its accessible time and name');
await capture('timetable-week-morning');
await tap(firstMorning, 'open the short event from the week');
await find('这天没跑', 'the short event opens its own actions');
await tap('编排整个学期', 'open the current plan again');
await tap(firstDay, 'remove the planned morning');
await find('已排 0', 'no remaining morning in the test plan');
await tap('完成', 'finish editing the spring calendar');
await scrollFind(node => node.text.includes('暑假'), 'the second term has its published summer break');
await capture('timetable-second-term');
await tap('周', 'keep the selected semester in week view');
await find('第 1 周', 'the upcoming semester starts at week one');
await find(node => node.words.includes('编译原理'), 'actual first week of B240402');
await capture('timetable-spring-week');
await chooseSemester('第二学期', 'reselect spring while the current semester is still autumn');
await find('第 1 周', 'reselecting the preview semester leaves the week unchanged');
await tap('今天', 'leave the semester preview');
await find(node => node.text.startsWith('第一学期'), 'today follows the current semester');
await chooseSemester('第二学期', 'select spring directly from week view');
await find('第 1 周', 'spring opens to the official first week');
await tap('今天', 'return to the actual week before checking exam history');
await examHistory();
await searchNavigation();
await link('/search/?scope=community', 'open the community scope');
await find(node => node.text.includes('全部来源'), 'community resolves the names of its sources', 30);
await tap(node => node.text.includes('全部来源'), 'show the community sources');
await find('南邮历年资料', 'the external exam archive has its published source name');
await find('南邮生存手册', 'the survival guide has its published source name');
await link('/', 'return to the timetable after browsing community sources');
await managedCourses();
await mapFloors();
// Leaving while uncached searches fetch blocks must not release the engine they still use.
for (const query of ['考试', '创新', '通信']) {
    startLink(`/search/?q=${encodeURIComponent(query)}`);
    await sleep(250);
    await link('/', `leave the in-flight search for ${query}`);
}
// Replace a query while its previous search is still fetching, then verify only the final input/results.
startLink('/search/?q=101');
await sleep(150);
startLink('/search/?q=102');
await find(node => node.class === 'android.widget.EditText' && node.text === '102', 'the last query replaces the earlier query');
await find('教1-102', 'the final query produces its own room result', 30);
await healthy('query replacement during a search');
await search101();
await routeDetails();
await knowledgeLinks();
await knowledgeFilters();
await referenceGroups();
await personalViews();
await aiTrace();
console.log(`Android smoke passed in ${clock()} (${profile()}); map and settings evidence: ${evidence}`);
}
} catch (error) {
    if (serial) {
        try { await capture('failure'); } catch { /* Preserve the original failure if the app/device is already gone. */ }
    }
    throw error;
} finally {
    screenServer?.server.kill();
    if (startedEmulator && serial) adb('emu', 'kill');
}
