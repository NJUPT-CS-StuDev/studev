import product from '../../product.json';
import { presentDialog } from '@hicancan/linen-ui';
import { CAMPUS_RELEASE_V5_PATH, V5_DATA_CACHE } from '../campus/world/release';

interface InstallEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const panel = document.querySelector<HTMLDialogElement>('[data-pwa-panel]');
const status = document.querySelector<HTMLElement>('[data-pwa-status]');
const install = document.querySelector<HTMLButtonElement>('[data-pwa-install]');
const save = document.querySelector<HTMLButtonElement>('[data-pwa-save]');
const help = document.querySelector<HTMLElement>('[data-pwa-install-help]');
const update = document.querySelector<HTMLElement>('[data-pwa-update]');
const refresh = document.querySelector<HTMLButtonElement>('[data-pwa-refresh]');
const updateBar = document.querySelector<HTMLElement>('[data-pwa-update-bar]');
let installEvent: InstallEvent | undefined;
let registration: ServiceWorkerRegistration | undefined;
let applying = false;
let ready = false;
let edition: string | undefined;

const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// The entries link straight to the APK; with the script loaded they open the panel, which
// adds the version and description. iPhone cannot install an APK: it gets the PWA guidance.
for (const entry of document.querySelectorAll<HTMLElement>('[data-pwa-open]')) {
    if (iPhone) entry.textContent = '添加到主屏幕';
    entry.addEventListener('click', event => { event.preventDefault(); openPanel(); });
}
if (iPhone) {
    for (const element of document.querySelectorAll<HTMLElement>('[data-app-android]')) element.hidden = true;
    const title = document.querySelector<HTMLElement>('[data-pwa-web-title]');
    if (title) title.textContent = '添加到主屏幕';
}

function openPanel() {
    if (panel) presentDialog(panel);
    void fetch(new URL(CAMPUS_RELEASE_V5_PATH, product.campusOrigin), { cache: 'no-cache' }).then(response => response.ok ? response.json() : null).then((data: { bytes?: number } | null) => {
        const copy = document.querySelector<HTMLElement>('[data-pwa-size]');
        if (copy && data?.bytes && Number.isFinite(data.bytes)) {
            const megabytes = Math.ceil(data.bytes / 1_000_000);
            copy.textContent = `地图和地点搜索会自动保存。完整数据还包括课表、考试、教室和通知，约 ${megabytes} MB。`;
        }
    }).catch(() => undefined);
}
document.querySelector('[data-pwa-close]')?.addEventListener('click', () => panel?.close());
document.querySelector('[data-pwa-dismiss]')?.addEventListener('click', () => { if (update) update.hidden = true; });
panel?.addEventListener('click', event => { if (event.target === panel) { const box = panel.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) panel.close(); } });

const standalone = matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
if (help && standalone) help.textContent = '已添加到主屏幕。';
else if (help && iPhone) help.textContent = '在 Safari 中点「分享」，选择「添加到主屏幕」，即可像应用一样打开。';
window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); installEvent = event as InstallEvent;
    if (install) install.hidden = false;
    if (help) help.hidden = true;
});
install?.addEventListener('click', async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === 'accepted' && help) { help.textContent = '已添加到主屏幕。'; help.hidden = false; }
    installEvent = undefined; install.hidden = true;
});

function connectionStatus() {
    if (!status) return;
    status.textContent = navigator.onLine
        ? (ready ? '校园地图与地点搜索已保存，可离线使用。' : '正在准备离线地图…')
        : (ready ? '当前离线 · 可以使用已保存的数据。' : '当前离线 · 本机的个人日程仍可使用。');
}
window.addEventListener('online', connectionStatus);
window.addEventListener('offline', connectionStatus);

// The update is offered only once a newer worker has installed and is waiting, so one tap switches.
function showUpdate() {
    if (!update || !registration?.waiting || !navigator.serviceWorker.controller) return;
    const title = update.querySelector<HTMLElement>('[data-pwa-headline]');
    if (title) title.textContent = 'StuDev 有新版本';
    update.hidden = false;
}
window.addEventListener('studev:campus-update', () => { if (update) update.hidden = false; });
function watchWorker(worker: ServiceWorker | null) {
    worker?.addEventListener('statechange', () => { if (worker.state === 'installed') showUpdate(); });
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
    async function prepare() {
        const { DATA_RELEASE } = await import('../campus/world/config');
        edition = DATA_RELEASE.version;
        try {
            const marker = await (await caches.open(V5_DATA_CACHE)).match('/__studev_offline_ready__');
            ready = !!marker && (await marker.json()).version === edition;
        } catch { ready = false; }
        connectionStatus();
        if (!ready && navigator.onLine) {
            const worker = (await navigator.serviceWorker.ready).active;
            worker?.postMessage({ type: 'SAVE_OFFLINE', version: edition, all: false });
        }
    }
    void prepare();
    window.addEventListener('online', prepare);
    navigator.serviceWorker.addEventListener('message', event => {
        const message = event.data;
        if (!edition || message?.version !== edition) return;
        if (message.type === 'OFFLINE_SAVING') { if (status) status.textContent = '正在保存，请保持页面打开…'; if (save) save.disabled = true; }
        if (message?.type === 'OFFLINE_READY') {
            ready = true; connectionStatus();
            if (status && message.all) status.textContent = '完整校园数据已保存，可离线使用。';
            if (save) save.disabled = false;
            window.dispatchEvent(new CustomEvent('studev:pwa-ready', { detail: message }));
        }
        if (message?.type === 'OFFLINE_PARTIAL') { if (status) status.textContent = '部分校园数据暂时无法保存，本机的个人日程仍可使用。'; if (save) save.disabled = false; }
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (applying) location.reload(); });
    navigator.serviceWorker.getRegistration('/').then(existing => !navigator.onLine && existing
        ? existing
        : navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })).then(registered => {
        registration = registered;
        if (registered.waiting) showUpdate();
        watchWorker(registered.installing);
        registered.addEventListener('updatefound', () => watchWorker(registered.installing));
        const check = () => { if (navigator.onLine) void registered.update().catch(() => undefined); };
        setInterval(check, 15 * 60_000);
        window.addEventListener('focus', check);
        check();
    }).catch(() => { if (ready || !navigator.onLine) connectionStatus(); else if (status) status.textContent = '暂时无法保存离线数据，请稍后重试。'; });
} else if (status) status.textContent = '联网时可以查看全部校园数据。';

save?.addEventListener('click', () => {
    const worker = navigator.serviceWorker?.controller || registration?.active;
    if (worker && edition) worker.postMessage({ type: 'SAVE_OFFLINE', version: edition, all: true });
});
refresh?.addEventListener('click', () => {
    const waiting = registration?.waiting;
    // Another tab may already have switched; then this page only needs to load again.
    if (!waiting) { location.reload(); return; }
    applying = true;
    refresh.textContent = '正在更新…'; refresh.disabled = true;
    if (updateBar) updateBar.hidden = false;
    waiting.postMessage({ type: 'SKIP_WAITING' });
});
