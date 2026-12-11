import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorldReceipt } from './prepare.mjs';

const sha256 = 'a'.repeat(64);
const receipt = {
    schema: 1,
    engine: { url: 'https://github.com/hicancan/luanti-wasm/releases/download/v1.2.3/luanti-wasm-www-v1.2.3.tar.gz', sha256 },
    world: { url: 'https://data.studev.cn/world/v1/world.pack', sha256 },
    places: { url: 'https://data.studev.cn/world/v1/places.json', sha256 },
};

test('world build uses checked release assets from the designated owners', () => {
    const parsed = parseWorldReceipt(receipt);
    assert.equal(parsed.engine.url.pathname, '/hicancan/luanti-wasm/releases/download/v1.2.3/luanti-wasm-www-v1.2.3.tar.gz');
    assert.equal(parsed.world.sha256, sha256);
    assert.equal(parsed.places.url.hostname, 'data.studev.cn');
});

test('world build rejects arbitrary hosts, unversioned URLs and missing digests', () => {
    for (const url of [
        'https://github.com/other/luanti-wasm/releases/download/v1/luanti-wasm-www-v1.tar.gz',
        'https://github.com/hicancan/luanti-wasm/releases/latest/download/luanti-wasm-www-v1.tar.gz',
        'https://other.example/luanti-wasm-www-v1.tar.gz',
        receipt.engine.url + '?q=secret',
    ]) assert.throws(() => parseWorldReceipt({ ...receipt, engine: { url,sha256 } }));
    assert.throws(() => parseWorldReceipt({ ...receipt, world: { url: receipt.world.url, sha256: 'short' } }));
});

test('world pack and place IDs cannot come from different snapshots', () => {
    assert.throws(() => parseWorldReceipt({ ...receipt, places: { url: 'https://data.studev.cn/world/v2/places.json', sha256 } }), /same release/);
});
