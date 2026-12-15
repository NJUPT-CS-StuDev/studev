import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'parse5';
import { join } from 'node:path';

const root = new URL('../../../dist/', import.meta.url);
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(text).join('');
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
function find(node, choose) {
    return [
        ...(choose(node) ? [node] : []),
        ...(node.childNodes ?? []).flatMap(child => find(child, choose)),
    ];
}
async function page(path = '') {
    return parse(await readFile(new URL(join(path, 'index.html'), root), 'utf8'));
}

test('desktop and phone open the native map without preloading the experimental world', async () => {
    const tree = await page();
    const bars = find(tree, node => node.nodeName === 'nav' && attr(node, 'aria-label') === '主导航');
    assert.equal(bars.length, 1);
    const nav = bars[0];
    const visible = find(nav, node => node.nodeName === 'a' && attr(node, 'hidden') === undefined);
    assert.deepEqual(visible.map(node => attr(node, 'aria-label')), ['日程', '搜索', '知识', '世界', 'AI']);
    const world = visible.find(node => attr(node, 'href') === '/map/');
    assert.equal(text(world).trim(), '世界');
    assert.equal(attr(world, 'data-astro-reload'), undefined);
    assert.equal(find(nav, node => attr(node, 'href') === '/world/').length, 0);
});

test('the game has a single exit to the map and no document controls', async () => {
    const tree = await page('world');
    const pane = find(tree, node => (attr(node, 'class') ?? '').split(' ').includes('world-game-pane')).at(0);
    assert.ok(pane);
    const exit = find(pane, node => attr(node, 'href') === '/map/').at(0);
    assert.match(text(exit), /三维地图/);
    assert.notEqual(attr(exit, 'data-astro-reload'), undefined);
    assert.equal(find(pane, node => node.nodeName === 'details').length, 0);
    assert.equal(find(pane, node => node.nodeName === 'a').length, 1);
    const map = find(await page('map'), node => (attr(node, 'class') ?? '').split(' ').includes('world-modes')).at(0);
    assert.equal(map, undefined);
});

test('the embedded runtime does not preload the website body font', async () => {
    const frame = await page('world/runtime');
    assert.equal(find(frame, node => attr(node, 'data-local-font-preload') !== undefined).length, 0);
    const home = await page();
    assert.ok(find(home, node => attr(node, 'data-local-font-preload') !== undefined).length > 0);
});

test('world credits in the user agreement retain OSM attribution and the source release notices', async () => {
    const tree = await page('terms');
    const credits = find(tree, node => attr(node, 'id') === 'world-credits').at(0);
    assert.ok(credits);
    const links = find(credits, node => node.nodeName === 'a');
    assert.match(text(credits), /produced using Copernicus WorldDEM-30/);
    for (const name of ['world', 'world/next', 'map']) {
        const body = await page(name);
        assert.doesNotMatch(text(body), /© OpenStreetMap|来源与许可/);
    }
    assert.ok(links.some(node => attr(node, 'href') === 'https://www.openstreetmap.org/copyright' &&
        text(node).trim() === '© OpenStreetMap contributors'));
    assert.ok(links.some(node => attr(node, 'href') ===
        'https://github.com/hicancan/njupt-map/blob/167c9f8b9f2c598d9fb9ba21f519fbd82cb0dd26/bindings/terrain/README.md'));
    assert.ok(links.some(node => attr(node, 'href')?.endsWith('/LICENSES.md')));
    assert.ok(links.some(node => attr(node, 'href')?.includes('/minetest_game/tree/9e895af')));
});
