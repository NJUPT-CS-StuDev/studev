/* Shell code and public campus snapshots have independent lifecycles. */
import { CAMPUS_RELEASE_V5_PATH, V5_DATA_CACHE, V5_META_CACHE, older, withReleaseLock, resourceAt, validV5Release, v5ResourcePaths } from '../campus/world/release.ts';
import { readsV5Formats } from '../campus/world/formats.ts';
const SHELL = `studev-shell-v5-${APP_VERSION}`;
const DATA = V5_DATA_CACHE;
const META = V5_META_CACHE;
const ENTRY = new URL(CAMPUS_RELEASE_V5_PATH, DATA_ORIGIN).href;
const CURRENT = '/__studev_current_release__';
let knownOrigins;
const SHELL_PATHS = ['/', '/map/', '/search/'];
const PAGE = /^\/(?:[A-Za-z0-9_-]+\/)*$/;
let saving;

async function announce(message) {
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    clients.forEach(client => client.postMessage(message));
}

/** The bundled assets a page, script or stylesheet names, as absolute URLs. */
function references(text, base) {
    // Vite emits absolute template-literal asset URLs. Relative strings are only
    // dependencies when imported or passed to new URL; WASM glue also contains
    // synthetic module identifiers such as "./kernel_bg.js" that are never fetched.
    return [
        ...text.matchAll(/["'`(,\s](\/_astro\/[^"'`()\s<>,]+)(?=["'`()\s,])/g),
        ...text.matchAll(/\b(?:from|import)\s*(?:\(\s*)?["'`]((?:\.\.?\/)[^"'`]+)["'`]/g),
        ...text.matchAll(/\bnew\s+URL\(\s*["'`]((?:\.\.?\/)[^"'`]+)["'`]/g),
    ].map(match => match[1]).filter(reference => !reference.includes('${')).map(reference => new URL(reference, base))
        .filter(asset => asset.origin === self.location.origin && asset.pathname.startsWith('/_astro/')).map(asset => asset.href);
}
const followed = type => /(javascript|text\/css|text\/html)/.test(type);

async function remember(url, cache, recursive, seen) {
    const absolute = new URL(url, self.location.origin).href;
    if (seen.has(absolute)) return;
    seen.add(absolute);
    // Bundled assets and versioned campus files are immutable. Pages are revalidated.
    let response = !recursive || new URL(absolute).pathname.startsWith('/_astro/') ? await cache.match(absolute) : undefined;
    if (!response) {
        response = await fetch(absolute, { credentials: 'omit', signal: AbortSignal.timeout(30_000) });
        if (!response.ok || response.status === 206 || (!recursive && response.headers.get('Content-Type')?.includes('text/html'))) throw new Error(`HTTP ${response.status}`);
        await cache.put(absolute, response.clone());
    }
    if (!recursive || !followed(response.headers.get('Content-Type') || '')) return;
    await Promise.all(references(await response.text(), absolute).map(asset => remember(asset, cache, true, seen)));
}

/** Every bundled asset a saved page reaches, read from the saved copies alone. */
async function reach(cache, roots) {
    const seen = new Set(), queue = [...roots];
    while (queue.length) {
        const [url, text] = queue.pop();
        for (const asset of references(text, url)) {
            if (seen.has(asset)) continue;
            seen.add(asset);
            const response = await cache.match(asset);
            if (response && followed(response.headers.get('Content-Type') || '')) queue.push([asset, await response.text()]);
        }
    }
    return seen;
}

/** Navigations revalidate their HTML. Offline copies include their bundled assets and stay usable during a site outage. */
async function page(event, request, path) {
    const cache = await caches.open(SHELL);
    const kept = await cache.match(path);
    const controller = kept ? new AbortController() : undefined;
    const timer = controller && setTimeout(() => controller.abort(), 2000);
    const network = fetch(request, { cache: 'no-cache', signal: controller?.signal ?? request.signal })
        .then(response => [response, response.clone(), response.clone()])
        .finally(() => { if (timer !== undefined) clearTimeout(timer); });
    event.waitUntil(network.then(async ([, copy, saved]) => {
        const type = copy.headers.get('Content-Type') || '';
        if (!copy.ok || copy.redirected || !type.includes('text/html')) return;
        const html = await copy.text(), before = kept && await kept.clone().text();
        if (html === before) return;
        const seen = new Set();
        await Promise.all(references(html, copy.url || request.url).map(asset => remember(asset, cache, true, seen)));
        await cache.put(path, saved);
        if (!before) return;
        const pages = await Promise.all((await cache.keys()).filter(key => new URL(key.url).pathname.endsWith('/'))
            .map(async key => [key.url, await (await cache.match(key)).text()]));
        const live = await reach(cache, pages);
        for (const asset of await reach(cache, [[request.url, before]])) if (!live.has(asset)) await cache.delete(asset);
    }).catch(() => undefined));
    try {
        const [response] = await network;
        return kept && response.status >= 500 ? kept : response;
    } catch {
        return kept ?? Response.error();
    }
}

async function saveFiles(paths, cache, recursive = false) {
    const seen = new Set();
    let cursor = 0;
    let failed = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
        while (cursor < paths.length) {
            const path = paths[cursor++];
            try { await remember(path, cache, recursive, seen); } catch { failed++; }
        }
    }));
    return failed;
}

async function readV5(response) {
    if (!response?.ok) throw new Error('v5 release unavailable');
    const release = await response.clone().json();
    if (!validV5Release(release) || !readsV5Formats(release.formats)) throw new Error('invalid v5 release');
    v5ResourcePaths(release);
    return release;
}

/** A late response must never roll back the cached campus entry. */
async function campusEntry(request, signal) {
    const meta = await caches.open(META);
    try {
        const response = await fetch(request, { cache: 'no-cache', signal });
        const next = await readV5(response);
        return await withReleaseLock(async () => {
            const previous = await meta.match(ENTRY);
            if (previous) {
                const kept = await readV5(previous).catch(() => undefined);
                if (kept && older(next, kept)) return previous;
            }
            await meta.put(ENTRY, response.clone());
            return response;
        });
    } catch (error) {
        const cached = await meta.match(ENTRY);
        if (!cached) throw error;
        return cached;
    }
}

/** Discover one complete v5 snapshot, with a matching offline copy when unreachable. */
async function ownRelease(version) {
    const release = await readV5(await campusEntry(ENTRY, AbortSignal.timeout(10_000)));
    if (release.version !== version) throw new Error('campus edition has changed');
    const entry = ENTRY;
    const complete = { ...release, core: release.core.map(path => resourceAt(path, entry)), all: release.all.map(path => resourceAt(path, entry)) };
    for (const key of ['base', 'map_base', 'knowledge_base', 'search_base', 'search_stable_base', 'texts_base']) if (release[key]) complete[key] = new URL(release[key], entry).href;
    return complete;
}

async function commitOffline(data, complete, all) {
    const meta = await caches.open(META);
    const previous = await meta.match(CURRENT);
    const last = previous && await previous.json();
    if (last && older(complete, last)) throw new Error('campus edition superseded');
    const ready = '/__studev_offline_ready__';
    const prior = await data.match(ready);
    const receipt = prior && await prior.json();
    const full = all || (receipt?.version === complete.version && receipt.all) || false;
    await meta.put(CURRENT, new Response(JSON.stringify(complete), { headers: { 'Content-Type': 'application/json' } }));
    await data.put(ready, Response.json({ version: complete.version, all: full }));
    knownOrigins = new Set([complete.base, complete.map_base, complete.knowledge_base, complete.search_base, complete.texts_base].filter(Boolean).map(value => new URL(value).origin));
    // A search engine keeps one cache per bundle it read; only the current snapshot's bundles stay.
    const current = [complete.base, complete.search_base, complete.search_stable_base].filter(Boolean).map(value => `wasm-search ${value}/`);
    for (const key of await caches.keys()) {
        if (!key.startsWith('wasm-search ') || current.some(prefix => key.startsWith(prefix))) continue;
        try {
            if (/^\/(?:search|data)\/v5-/.test(new URL(key.slice('wasm-search '.length)).pathname)) await caches.delete(key);
        } catch { /* Keep unknown or legacy caches. */ }
    }
}

async function publicOrigin(origin) {
    if (PUBLIC_ORIGINS.includes(origin)) return true;
    if (!knownOrigins) {
        knownOrigins = new Set();
        try {
            const response = await (await caches.open(META)).match(CURRENT);
            const release = response && await response.json();
            for (const value of [release?.base, release?.map_base, release?.knowledge_base, release?.search_base, release?.texts_base]) if (value) knownOrigins.add(new URL(value).origin);
        } catch { /* An unrelated origin is never written to this cache. */ }
    }
    return knownOrigins.has(origin);
}

/** A campus outage must never prevent a new app from reading local files offline. */
async function install() {
    const shell = await caches.open(SHELL);
    const files = [...SHELL_PATHS, '/manifest.webmanifest', '/pwa-icons/180.png', '/pwa-icons/192.png', '/pwa-icons/512.png', '/pwa-icons/512-maskable.png'];
    if (await saveFiles(files, shell, true)) throw new Error('the app shell is not saved');
}

async function save(version, all) {
    await announce({ type: 'OFFLINE_SAVING', version });
    const release = await ownRelease(version);
    const data = await caches.open(DATA);
    const failed = await saveFiles(all ? release.all : release.core, data);
    if (!failed) await withReleaseLock(() => commitOffline(data, release, all));
    await announce({ type: failed ? 'OFFLINE_PARTIAL' : 'OFFLINE_READY', version: release.version, all, failed });
}

function saveCampus(version, all) {
    if (saving) {
        if (saving.version === version && (!all || saving.all)) return saving.task;
        return saving.task.then(() => saveCampus(version, all));
    }
    const task = save(version, all).catch(() => announce({ type: 'OFFLINE_PARTIAL', version })).finally(() => { saving = undefined; });
    saving = { version, all, task };
    return task;
}

self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        // Versioned component URLs remain stable across data updates. Retire the
        // previous app-bound cache mechanism once this worker is active.
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('studev-shell-v5-') && key !== SHELL).map(key => caches.delete(key)));
        await self.clients.claim();
        await announce({ type: 'WORKER_ACTIVE', version: APP_VERSION });
    })());
});
self.addEventListener('message', event => {
    if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
    if (event.data?.type === 'SAVE_OFFLINE' && typeof event.data.version === 'string') {
        event.waitUntil(saveCampus(event.data.version, Boolean(event.data.all)));
    }
});

async function rangeResponse(response, header) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416 });
    const body = await response.arrayBuffer();
    const size = body.byteLength;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] ? Math.min(match[2] ? Number(match[2]) : size - 1, size - 1) : size - 1;
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const headers = new Headers(response.headers);
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    headers.set('Accept-Ranges', 'bytes');
    return new Response(body.slice(start, end + 1), { status: 206, headers });
}

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    const publicData = /^\/(data|space|knowledge|search|texts)\/v5-/.test(url.pathname);
    if (request.method !== 'GET' || (url.origin !== self.location.origin && !publicData && url.href !== ENTRY)) return;
    const path = url.pathname;
    // The game must receive the origin's isolation headers on its documents.
    if (url.origin === self.location.origin && (path === '/world' || path.startsWith('/world/'))) return;
    if (url.href === ENTRY) {
        event.respondWith(campusEntry(request).catch(() => Response.error()));
        return;
    }
    if (request.mode === 'navigate') {
        // Pages are static shells: what anyone sees in them comes from the platform afterwards, never from the page.
        if (url.origin !== self.location.origin || !PAGE.test(path)) return;
        event.respondWith(page(event, request, path));
        return;
    }
    if (!publicData && !path.startsWith('/_astro/') && !path.startsWith('/pwa-icons/') && path !== '/manifest.webmanifest') return;
    event.respondWith((async () => {
        if (publicData && !await publicOrigin(url.origin)) return fetch(request);
        const cache = await caches.open(publicData ? DATA : SHELL);
        // Reuse a complete offline archive when present. An online range read
        // stays a range read: search must not wait for an entire pack to cache.
        const range = request.headers.get('Range');
        const key = request.url;
        let response = await cache.match(key);
        if (!response) {
            response = await fetch(request);
            if (response.ok && response.status !== 206 && !(publicData && response.headers.get('Content-Type')?.includes('text/html'))) {
                event.waitUntil(cache.put(key, response.clone()));
            }
        }
        return range && response.status === 200 ? rangeResponse(response, range) : response;
    })());
});
