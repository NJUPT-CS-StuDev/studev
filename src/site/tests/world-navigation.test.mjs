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

test('desktop and phone world links enter the isolated game with a document navigation', async () => {
    const tree = await page();
    for (const navClass of ['site-nav', 'phone-tabs']) {
        const nav = find(tree, node => node.nodeName === 'nav' && (attr(node, 'class') ?? '').split(' ').includes(navClass)).at(0);
        assert.ok(nav, navClass);
        const world = find(nav, node => node.nodeName === 'a' && attr(node, 'href') === '/world/').at(0);
        assert.ok(world, navClass);
        assert.equal(text(world).trim(), '世界');
        assert.notEqual(attr(world, 'data-astro-reload'), undefined);
        assert.equal(attr(world, 'data-astro-prefetch'), 'false');
    }
});

test('game and existing map advertise different selected modes and retain their own URLs', async () => {
    for (const path of ['world', 'map']) {
        const tree = await page(path);
        const modes = find(tree, node => node.nodeName === 'nav' && (attr(node, 'class') ?? '').split(' ').includes('world-modes')).at(0);
        assert.ok(modes, path);
        const anchors = find(modes, node => node.nodeName === 'a');
        assert.deepEqual(anchors.map(node => [text(node).trim(), attr(node, 'href')]), [
            ['游戏', '/world/'], ['地图', '/map/'],
        ]);
        assert.deepEqual(anchors.filter(node => attr(node, 'aria-current') === 'page').map(node => attr(node, 'href')), [`/${path}/`]);
        assert.notEqual(attr(anchors[0], 'data-astro-reload'), undefined);
    }
});

test('the game mode control and the compact credits disclosure overlay the game pane', async () => {
    const tree = await page('world');
    const pane = find(tree, node => (attr(node, 'class') ?? '').split(' ').includes('world-game-pane')).at(0);
    assert.ok(pane);
    const tools = find(pane, node => (attr(node, 'class') ?? '').split(' ').includes('world-game-tools')).at(0);
    assert.ok(tools);
    const nav = find(tools, node => node.nodeName === 'nav').at(0);
    assert.ok((attr(nav, 'class') ?? '').split(' ').includes('world-modes-floating'));
    const details = find(tools, node => node.nodeName === 'details').at(0);
    assert.ok(details);
    assert.equal(attr(details, 'open'), undefined);
    assert.equal(text(find(details, node => node.nodeName === 'summary').at(0)).trim(), '来源与许可');
    assert.equal(find(details, node => node.nodeName === 'a').length, 5);
    const map = find(await page('map'), node => (attr(node, 'class') ?? '').split(' ').includes('world-modes')).at(0);
    assert.ok(map);
    assert.ok(!(attr(map, 'class') ?? '').split(' ').includes('world-modes-floating'));
});

test('the embedded runtime does not preload the website body font', async () => {
    const frame = await page('world/runtime');
    assert.equal(find(frame, node => attr(node, 'data-local-font-preload') !== undefined).length, 0);
    const home = await page();
    assert.ok(find(home, node => attr(node, 'data-local-font-preload') !== undefined).length > 0);
});

test('expanded world credits retain OSM attribution and the source release notices', async () => {
    const tree = await page('world');
    const credits = find(tree, node => node.nodeName === 'aside' && attr(node, 'class') === 'world-credits').at(0);
    assert.ok(credits);
    const links = find(credits, node => node.nodeName === 'a');
    assert.ok(links.some(node => attr(node, 'href') === 'https://www.openstreetmap.org/copyright' &&
        text(node).trim() === '© OpenStreetMap contributors'));
    assert.ok(links.some(node => attr(node, 'href') ===
        'https://github.com/hicancan/njupt-map/blob/167c9f8b9f2c598d9fb9ba21f519fbd82cb0dd26/bindings/terrain/README.md'));
    assert.ok(links.some(node => attr(node, 'href')?.endsWith('/LICENSES.md')));
    assert.ok(links.some(node => attr(node, 'href')?.includes('/minetest_game/tree/9e895af')));
});
