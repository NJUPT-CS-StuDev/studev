import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { serveWorld } from './world-origin.mjs';

const evidence = resolve(process.env.WORLD_EVIDENCE_DIR || 'artifacts/world-app-embed');
await mkdir(evidence, { recursive: true });
const server = await serveWorld(resolve(process.env.WORLD_DIST || 'dist'), resolve('edgeone.json'));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.WORLD_CHROMIUM || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const selectors = ['html', 'body', 'main.main-fill', '.world-game-pane', '.world-game', 'iframe[data-world-engine]'];
  for (const [name, path, embedded] of [
    ['app', '/world/?embed=app', true],
    ['web', '/world/', false],
    ['other-value', '/world/?embed=web', false],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 411, height: 740 }, isMobile: true, hasTouch: true,
      locale: 'zh-CN', serviceWorkers: 'block',
    });
    try {
      await context.addInitScript(() => {
        if (window === window.top) {
          window.addEventListener('studev:world-state', ({ detail }) => {
            if (detail.type === 'player-ready') document.documentElement.dataset.worldSmokeReady = '';
            if (detail.type === 'error') document.documentElement.dataset.worldSmokeError = detail.reason;
          });
        }
      });
      const page = await context.newPage();
      await page.goto(server.origin + path);
      await page.locator('iframe[data-world-engine]').waitFor({ state: 'attached' });
      const measure = () => page.evaluate(selectors => ({
        height: document.documentElement.clientHeight,
        embed: document.documentElement.hasAttribute('data-world-app-embed'),
        fill: document.documentElement.hasAttribute('data-world-fill'),
        webNav: [...document.querySelectorAll('nav[aria-label="主导航"]')].filter(n => n.getClientRects().length).length,
        mapExitVisible: document.querySelector('.return-to-map').getClientRects().length > 0,
        boxes: selectors.map(s => {
          const { top, left, width, height } = document.querySelector(s).getBoundingClientRect();
          return { top, left, width, height };
        }),
      }), selectors);
      // On touch-first pages, both the app and ordinary web layout fill the
      // viewport. Only the app removes the game/map control.
      assert.equal(await page.locator('.site-header').isVisible(), false, name);
      assert.equal(await page.locator('.phone-tabs').isVisible(), false, name);
      assert.equal(await page.locator('.world-credit-disclosure summary').isVisible(), true, name);
      if (embedded) {
        const button = await page.locator('.world-credit-disclosure summary').boundingBox();
        assert.ok(button.x > 411 / 2, 'the native map and fullscreen buttons own the left edge');
      }
      await page.locator('.world-credit-disclosure summary').click();
      assert.equal(await page.locator('.world-credits a:visible').count(), 5, name);
      await page.locator('.world-credit-disclosure summary').click();

      for (const height of embedded ? [740, 610, 740] : [740]) {
        await page.setViewportSize({ width: 411, height });
        const actual = await measure();
        assert.equal(actual.height, height, name);
        assert.equal(actual.embed, embedded, name);
        assert.equal(actual.fill, true, name);
        assert.equal(actual.webNav, 0, name);
        assert.equal(actual.mapExitVisible, !embedded, name);
        assert.deepEqual(actual.boxes, selectors.map(() => ({ top: 0, left: 0, width: 411, height })), name);
        console.log(name, JSON.stringify(actual));
      }
      if (name === 'other-value') continue;
      await page.locator('html[data-world-smoke-ready], html[data-world-smoke-error]').waitFor({ timeout: 120_000 });
      assert.equal(await page.locator('html').getAttribute('data-world-smoke-error'), null, name);
      const canvas = page.frameLocator('iframe[data-world-engine]').locator('#canvas');
      assert.ok((await canvas.boundingBox())?.height > 0, name);
      await page.screenshot({ path: join(evidence, name + '.png') });
      if (embedded) {
        // Native menu is drawn inside the canvas. Keep the capture for visual inspection.
        await canvas.focus();
        await page.keyboard.press('Escape');
        await page.waitForTimeout(350);
        await page.screenshot({ path: join(evidence, name + '-pause.png') });
      }
    } finally { await context.close(); }
  }
  const desktop = await browser.newContext({ viewport: { width: 1100, height: 740 }, hasTouch: false });
  try {
    const page = await desktop.newPage();
    await page.goto(server.origin + '/world/', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator('html').getAttribute('data-world-fill'), null);
    assert.equal(await page.locator('.site-header').isVisible(), true);
    assert.equal(await page.locator('.return-to-map').isVisible(), true);
  } finally { await desktop.close(); }

  const context = await browser.newContext({ viewport: { width: 411, height: 740 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await page.goto(server.origin + '/map/?embed=app', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator('html').getAttribute('data-world-app-embed'), null);
    assert.equal(await page.locator('.phone-tabs').isVisible(), true);
  } finally { await context.close(); }
} finally {
  await browser?.close();
  await server.close();
}
