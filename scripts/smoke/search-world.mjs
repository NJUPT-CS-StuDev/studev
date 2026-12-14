// Real compiled search, production UI and native world. Only the data CDN transport
// is mirrored from this build's snapshot; no search results or player events are injected.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';
import { CAMPUS_POINTER_V5_PATH, campusPointer } from '../../src/campus/world/release.ts';

const site = await serveWorld('dist', 'edgeone.json');
let data, browser;
try {
    data = await serveWorld('public', 'edgeone.json');
    const campus = JSON.parse(await readFile('src/data/campus-release.json'));
    const product = JSON.parse(await readFile('product.json'));
    const release = JSON.parse(await readFile('dist/world/release.json'));
    const index = JSON.parse(await readFile(`dist/world/assets/${release.places}/places.json`));
    const target = '仙林/图书馆南侧停车场', absent = '仙林/图书馆', unsafe = '仙林/南门';
    assert.deepEqual(index.places[target], [91, -12, -252]);
    assert.ok(!Object.hasOwn(index.places, absent) && !Object.hasOwn(index.unavailable, absent));
    assert.equal(index.unavailable[unsafe], 'unsafe-support');

    browser = await chromium.launch({ executablePath: process.env.WORLD_CHROMIUM || undefined, headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route(product.campusOrigin + '/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === CAMPUS_POINTER_V5_PATH) return route.fulfill({ json: campusPointer(campus), headers: { 'access-control-allow-origin': site.origin } });
        const replay = await route.fetch({ url: data.origin + url.pathname + url.search });
        try { await route.fulfill({ response: replay, headers: { ...replay.headers(), 'access-control-allow-origin': site.origin } }); } finally { await replay.dispose(); }
    });
    await ctx.addInitScript(() => {
        window.states = [];
        window.addEventListener('studev:world-state', e => { if (e.detail.type !== 'progress') window.states.push(e.detail); });
    });
    const page = await ctx.newPage();
    const query = '图书馆';
    await page.goto(site.origin + '/search/?' + new URLSearchParams({ q: query, scope: 'place', source: 'places' }), { waitUntil: 'domcontentloaded' });
    const place = id => page.locator(`a.hit.entity[href="/map/?place=${encodeURI(id)}"]`);
    const gameHref = id => '/world/?' + new URLSearchParams({ at: id });
    const game = page.locator(`a.game-action[href="${gameHref(target)}"]`);
    await game.waitFor();
    assert.equal(await place(target).count(), 1);
    assert.equal(await place(absent).count(), 1);
    assert.equal(await page.locator(`a[href="${gameHref(absent)}"]`).count(), 0);
    const input = page.getByRole('textbox', { name: '搜索' });
    // Keep this visit's already-validated index; a negative check during fetch would prove nothing.
    await input.fill('南门');
    await place(unsafe).waitFor();
    assert.equal(await page.locator(`a[href="${gameHref(unsafe)}"]`).count(), 0);
    await input.fill(query);
    await game.waitFor();
    assert.equal(await game.getAttribute('data-astro-prefetch'), 'false');
    assert.ok(!site.transfers.some(r => /\.(?:pack|wasm)$/.test(r.path) && r.path.startsWith('/world/')));
    await game.click();
    await page.waitForURL(url => url.pathname === '/world/' && url.searchParams.get('at') === target);
    await page.waitForFunction(() => window.states.some(s => s.type === 'player-ready' || s.type === 'error'), null, { timeout: 180_000 });
    const states = await page.evaluate(() => window.states);
    assert.ok(states.some(s => s.type === 'player-ready') && !states.some(s => s.type === 'error' || s.type === 'invalid-place'), JSON.stringify(states));
    assert.deepEqual(states.find(s => s.type === 'position' && s.phase === 'teleport')?.position, index.places[target]);
    // Allow the native save interval to persist the new, non-default location before retesting direct links.
    await page.waitForTimeout(12000);
    const saved = await page.evaluate(() => window.states.filter(s => s.type === 'position').at(-1).position);
    const refusals = [];
    for (const [id, reason] of [[absent, 'unknown-id'], [unsafe, 'unsafe-support']]) {
        await page.goto('about:blank');
        await page.goto(site.origin + gameHref(id), { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.states.some(s => s.type === 'player-ready' || s.type === 'error'), null, { timeout: 180_000 });
        const events = await page.evaluate(() => window.states);
        assert.ok(events.some(s => s.type === 'player-ready') && !events.some(s => s.type === 'error' || s.phase === 'teleport'));
        assert.equal(events.find(s => s.type === 'invalid-place')?.reason, reason);
        const joined = events.find(s => s.type === 'position' && s.phase === 'join')?.position;
        assert.ok(joined && Math.hypot(...joined.map((n, i) => n - saved[i])) <= 1, 'rejected link changed the saved position');
        refusals.push({ id, reason, joined, saved });
    }
    console.log(JSON.stringify({ refusals, campus: campus.version, world: release.world, places: release.places, target, position: index.places[target], absent, unsafe }));
} finally {
    await browser?.close();
    await data?.close();
    await site.close();
}
