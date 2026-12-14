import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createPlatformHandler } from '../server/app.mjs';
import { memoryBlob, testEnvironment } from './fixtures.mjs';
import { exportState, EXPORT_LIMITS as lim } from '../server/state-export.mjs';
import { edgeRoute, forwardProof } from '../server/routes.mjs';

const token = randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
const env = { PLATFORM_ENABLED: 'true', PLATFORM_ORIGIN: 'http://127.0.0.1',
  PLATFORM_SESSION_SECRET: randomBytes(32).toString('hex'), PLATFORM_STATE_EXPORT_TOKEN_SHA256: hash(token) };
const route = '/api/platform/state/export';
const bearer = { authorization: 'Bearer ' + token };
const key = i => 'platform-v1/records/' + String(i).padStart(3, '0') + '.json';
const request = (p = route, headers = bearer, method = 'GET') => new Request(new URL(p, env.PLATFORM_ORIGIN), { headers, method });

function source(rows) {
  const calls = [], values = new Map(rows), all = () => [...values.keys()].sort();
  return {
    calls, values,
    async list(opts) {
      calls.push(['list', opts]);
      assert.equal(opts.paginate, false); assert.equal(opts.consistency, 'strong');
      assert.equal(opts.limit, lim.keys); assert.equal(opts.prefix, 'platform-v1/');
      const start = opts.cursor ? all().indexOf(opts.cursor.replace('store/internal-marker:', '')) + 1 : 0;
      if (opts.cursor) assert.ok(start > 0);
      const keys = all().slice(start, start + opts.limit);
      return { blobs: keys.map(k => ({ key: k, etag: '&quot;' + hash(values.get(k)) + '&quot;' })), directories: [],
        ...(start + keys.length < values.size ? { cursor: 'store/internal-marker:' + keys.at(-1) } : {}) };
    },
    async getMetadata(k, opts) {
      assert.equal(opts.consistency, 'strong');
      calls.push(['head', k]); const value = values.get(k);
      return value && { etag: '"' + hash(value) + '"', headers: { 'content-length': String(value.length) } };
    },
    async get(k, opts) {
      assert.deepEqual(opts, { type: 'arrayBuffer', consistency: 'strong' }); calls.push(['get', k]);
      return Uint8Array.from(values.get(k)).buffer;
    },
  };
}
const handler = (s, open = () => s) => createPlatformHandler({ getStore: open, stateExport: exportState });
async function walk(handle, req = request()) {
  const rows = [], pages = [];
  for (let i = 0; i < 20; i++) {
    const res = await handle({ request: req, env });
    assert.equal(res.status, 200); assert.match(res.headers.get('cache-control'), /no-store/);
    const bytes = Buffer.from(await res.arrayBuffer()); assert.ok(bytes.byteLength <= lim.pageBytes);
    const page = JSON.parse(bytes); pages.push(page); rows.push(...page.records);
    for (const r of page.records) assert.equal(hash(Buffer.from(r.data, 'base64')), r.sha256);
    if (page.nextCursor === null) return { rows, pages };
    req = request(route + '?cursor=' + encodeURIComponent(page.nextCursor));
  }
  assert.fail('cursor never completed');
}

test('missing, ordinary sessions, cross-origin and method cannot even open the store', async () => {
  let opens = 0; const run = handler(null, () => { opens++; throw Error(); });
  for (const [headers, method, code, config] of [
    [{}, 'GET', 401], [{ authorization: 'Bearer unrelated' }, 'GET', 401],
    [{ authorization: 'Bearer ' + 'z'.repeat(43) }, 'GET', 403],
    [{ authorization: 'Bearer ' + 'z'.repeat(160) }, 'GET', 401],
    [{ cookie: 'session=test' }, 'GET', 403],
    [{ ...bearer, origin: 'https://example.invalid' }, 'GET', 403],
    [{ ...bearer, 'sec-fetch-site': 'same-origin' }, 'GET', 403],
    [bearer, 'POST', 405], [bearer, 'DELETE', 405],
    [bearer, 'GET', 503, { ...env, PLATFORM_STATE_EXPORT_TOKEN_SHA256: undefined }],
  ]) {
    const res = await run({ request: request(route, headers, method), env: config ?? env });
    assert.equal(res.status, code); assert.match(res.headers.get('cache-control'), /no-store/);
    assert.ok(!(await res.text()).includes(token));
  }
  assert.equal(opens, 0);
});

test('scope cannot authenticate another platform route; state export runs in Node only', async () => {
  assert.equal(edgeRoute('GET', route), false);
  const baseline = (await testEnvironment()).env;
  const res = await handler(source([]))({ request: request('/api/platform/auth/session'), env: { ...baseline, ...env } });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'TOKEN_INVALID');
});

test('loopback public HTTP contract, opaque provider pages and non-UTF8 bytes round-trip', async t => {
  const fixture = Array.from({ length: 70 }, (_, i) => [key(i), Buffer.from([i, 255, 0, 10])]);
  const s = source(fixture), h = handler(s);
  const server = createServer(async (req, res) => {
    const out = await h({ request: request(req.url, req.headers, req.method), env });
    res.writeHead(out.status, Object.fromEntries(out.headers)); res.end(Buffer.from(await out.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const { rows, pages } = await walk(({ request: req }) => fetch(base + new URL(req.url).pathname + new URL(req.url).search,
    { headers: bearer, redirect: 'manual' }));
  assert.deepEqual(pages.map(p => p.records.length), [32, 32, 6]);
  assert.deepEqual(rows.map(r => [r.key, Buffer.from(r.data, 'base64')]), fixture);
  assert.equal(s.calls.filter(([kind]) => kind === 'list').length, 3);
  assert.ok(pages.every(p => !p.nextCursor || !Buffer.from(p.nextCursor, 'base64url').includes(Buffer.from('internal-marker'))));
});

test('mid-list byte split does not lose or duplicate records and detects changed prefix', async () => {
  const big = Buffer.alloc(1_300_000, 120);
  const s = source([[key(0), big], [key(1), big], [key(2), Buffer.from('小文字')]]);
  const h = handler(s), { rows, pages } = await walk(h);
  assert.deepEqual(pages.map(p => p.records.length), [1, 2]); assert.equal(new Set(rows.map(r => r.key)).size, 3);
  s.values.set(key(0), Buffer.from('changed'));
  const res = await h({ request: request(route + '?cursor=' + pages[0].nextCursor), env });
  assert.equal(res.status, 409);
});

test('invalid cursors and attempts to select a namespace are rejected before listing', async () => {
  const s = source([]), h = handler(s);
  for (const q of ['?cursor=', '?cursor=junk', '?cursor=x&cursor=y', '?cursor=' + 'a'.repeat(4097), '?prefix=foreign']) {
    assert.equal((await h({ request: request(route + q), env })).status, 400);
  }
  assert.equal(s.calls.length, 0);
  assert.deepEqual((await walk(h)).rows, []);
});

test('over-limit record fails before downloading content; no partial page is returned', async () => {
  const s = source([[key(0), Buffer.alloc(lim.recordBytes + 1)]]);
  const res = await handler(s)({ request: request(), env });
  assert.equal(res.status, 413); assert.equal((await res.json()).error.code, 'RECORD_TOO_LARGE');
  assert.equal(s.calls.some(([k]) => k === 'get'), false);
});

test('post-read mutation, absent metadata and malformed provider pages are fail-closed', async () => {
  const s = source([[key(0), Buffer.from('one')]]), orig = s.get.bind(s);
  s.get = async (...args) => { const val = await orig(...args); s.values.set(key(0), Buffer.from('two')); return val; };
  assert.equal((await handler(s)({ request: request(), env })).status, 409);
  s.getMetadata = async () => null;
  assert.equal((await handler(s)({ request: request(), env })).status, 409);
  const ambiguous = ['private/foreign', 'platform-v1/a%2Fb', 'platform-v1/./a', 'platform-v1/x//a'];
  for (const page of [...ambiguous.map(key => ({ blobs: [{ key, etag: '"x"' }] })), { blobs: [], cursor: 'never' },
    { blobs: [{ key: key(0), etag: '1' }, { key: key(0), etag: '1' }] }]) {
    s.list = async () => page;
    assert.equal((await handler(s)({ request: request(), env })).status, 503);
  }
});

test('virtual cumulative deadline stops before first GET; no follow-up reads on timeout', async () => {
  const s = source([[key(0), Buffer.from('one')]]); let ms = 0, heads = 0;
  s.getMetadata = async () => { ms += lim.ms + 1; heads++; return null; };
  await assert.rejects(exportState(request(), env, () => s, () => ms), e => e.status === 504 && e.code === 'EXPORT_DEADLINE');
  assert.equal(heads, 1); assert.equal(s.calls.some(([kind]) => kind === 'get'), false);
});

test('direct Node route refuses unsigned requests, signed forward still requires its own export scope', async () => {
  globalThis.__STUDEV_ACADEMIC_YEAR__ = 'test';
  const { onRequest } = await import('../server/node.mjs');
  const internal = '/node/platform/state/export', when = Date.now(), address = '127.0.0.1';
  let res = await onRequest({ request: request(internal), env }); assert.equal(res.status, 404);
  const proof = forwardProof((key, data) => createHmac('sha256', key).update(data).digest('hex'),
    env.PLATFORM_SESSION_SECRET, when, address, 'GET', route);
  res = await onRequest({ request: request(internal, { 'x-studev-at': String(when), 'x-studev-client': address, 'x-studev-proof': proof }), env });
  assert.equal(res.status, 401); assert.equal((await res.json()).error.code, 'EXPORT_CREDENTIAL_REQUIRED');
});

test('operator snapshots never read personal schedule entries', async () => {
  const privateKey = 'platform-v1/personal/account/term/00000001.json';
  const store = source([[privateKey, Buffer.from('{}')], [key(1), Buffer.from('{}')]]);
  const response = await handler(store)({ request: request(), env });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).records.map(record => record.key), [key(1)]);
  assert.equal(store.calls.some(([, value]) => value === privateKey), false);
});

test('the attachment manifest is machine-only and a changed snapshot cannot resume', async () => {
  const store = memoryBlob();
  const path = '/api/platform/state/attachments';
  const handle = handler(store);
  const read = (url, headers = bearer) => handle({ request: request(url, headers), env });
  const insert = async i => {
    const id = '00000000-0000-0000-0000-' + String(i).padStart(12, '0');
    const file = { id, objectKey: 'studev-submissions/collection/form/term/final/' + [id, id, id].join('/'),
      type: 'text/plain', size: 1, etag: '"' + '0'.repeat(32) + '"', name: 'private.txt' };
    await store.setJSON('platform-v1/collection/submissions/form/term/' + id + '/00000001.json',
      { id, itemId: 'form', roundId: 'term', revision: 1, files: [file], studentName: 'private' });
  };
  for (let i = 0; i <= lim.keys; i++) await insert(i);
  assert.equal((await read(path, {})).status, 401);
  assert.equal((await read(path, { ...bearer, cookie: 'browser=1' })).status, 403);
  const page = await (await read(path)).json();
  assert.equal(page.records.length, lim.keys);
  assert.equal(JSON.stringify(page).includes('private'), false);
  const cursor = '?cursor=' + page.nextCursor;
  assert.equal((await read(route + cursor)).status, 400);
  const last = await (await read(path + cursor)).json();
  assert.equal(last.records.length, 1);
  assert.equal(last.nextCursor, null);
  await insert(lim.keys + 1);
  assert.equal((await read(path + cursor)).status, 409);
});
