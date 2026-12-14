// Called in a child with an explicit synthetic environment. All fetches are intercepted;
// this file does not call the real network, and the production handlers/SDK are unmodified.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
const hash = b => createHash('sha256').update(b).digest('hex');
const sha = randomBytes(32).toString('base64url');
const origin = 'http://127.0.0.1', route = '/api/platform/state/export';
const env = { PLATFORM_ORIGIN: origin, PLATFORM_ENABLED: 'true', PLATFORM_STATE_EXPORT_TOKEN_SHA256: hash(sha),
  PLATFORM_SESSION_SECRET: randomBytes(32).toString('hex') };
const store = 'fixture/project/studev-collections/';
const records = new Map(Array.from({ length: 35 }, (_, i) => [
  store + 'platform-v1/合成/' + String(i).padStart(3, '0') + '.json', Buffer.from([i, 0xff, 0, 0x20, 0x81]),
]));
const trace = { edge: 0, sts: 0, lists: 0, gets: 0, heads: 0, writes: 0, unexpected: 0 };
const marker = [...records.keys()][31], expectedHost = 'fixture-project.blob-nocache.edgeone.site';
globalThis.__STUDEV_ACADEMIC_YEAR__ = 'fixture';
const { onRequest: node } = await import('../../server/node.mjs');
const { onRequest: edge } = await import('../../server/edge.mjs');
globalThis.fetch = async (input, init) => {
  const u = new URL(input), method = init.method;
  if (u.origin === origin && u.pathname === '/node/platform/state/export') {
    trace.edge++;
    return node({ request: new Request(input, init), env });
  }
  if (u.hostname === 'blob-sts.edgeone.site' && method === 'POST') {
    trace.sts++;
    return Response.json({ tmpSecretId: 'fixture-id', tmpSecretKey: 'fixture-key', sessionToken: 'fixture-session',
      expiredTime: Math.floor(Date.now() / 1000) + 3600, appId: 'fixture', projectId: 'project', resourcePrefix: 'fixture/project/*' });
  }
  if (u.hostname === expectedHost) {
    if (method === 'GET' && u.pathname === '/') {
      trace.lists++;
      assert.equal(u.searchParams.get('prefix'), store + 'platform-v1/');
      assert.equal(u.searchParams.get('max-keys'), '32');
      const after = u.searchParams.get('marker');
      assert.equal(after, trace.lists === 1 ? null : marker);
      const batch = Array.from(records.entries()).slice(after ? 32 : 0, after ? 35 : 32);
      const body = batch.map(([key, b]) => '<Contents><Key>' + key + '</Key><ETag>&quot;' + hash(b) + '&quot;</ETag></Contents>').join('');
      return new Response('<ListBucketResult>' + body + '<IsTruncated>' + !after + '</IsTruncated>' +
        (!after ? '<NextMarker>' + marker + '</NextMarker>' : '') + '</ListBucketResult>');
    }
    const bytes = records.get(decodeURIComponent(u.pathname.slice(1)));
    if (bytes && ['GET', 'HEAD'].includes(method)) {
      if (method === 'HEAD') trace.heads++; else trace.gets++;
      return new Response(method === 'HEAD' ? null : bytes, { headers: { ETag: '"' + hash(bytes) + '"', 'Content-Length': String(bytes.length) } });
    }
    if (!['GET', 'HEAD'].includes(method)) trace.writes++;
  }
  // No network fallback, even when the SDK tries an undocumented endpoint.
  trace.unexpected++; return new Response(null, { status: 418 });
};
const observed = new Map(), pages = [];
let next = null;
do {
  assert.ok(pages.length < 3);
  const url = new URL(route, origin); if (next) url.searchParams.set('cursor', next);
  const res = await edge({ request: new Request(url, { headers: { authorization: 'Bearer ' + sha } }), env, eo: { clientIp: '127.0.0.1' } });
  const page = await res.json(); assert.equal(res.status, 200, page.error?.code);
  assert.match(res.headers.get('cache-control'), /no-store/); assert.equal(page.version, 1);
  pages.push(page.records.length);
  for (const r of page.records) {
    assert.ok(!observed.has(store + r.key)); const data = Buffer.from(r.data, 'base64');
    assert.equal(hash(data), r.sha256); observed.set(store + r.key, data);
  }
  next = page.nextCursor;
} while (next);
assert.deepEqual(observed, records); assert.deepEqual(pages, [32, 3]);
assert.deepEqual(trace, { edge: 2, sts: 1, lists: 2, gets: 35, heads: 70, writes: 0, unexpected: 0 });
console.log(JSON.stringify({ pages, records: observed.size, bytes: [...observed.values()].reduce((sum, r) => sum + r.length, 0), trace }));
