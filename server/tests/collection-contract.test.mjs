// Observed public responses at abaf5bdc8858. No real account, storage or outbound calls.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as collections from '../contract/collections.mjs';
import * as organizations from '../contract/organizations.mjs';
import { createPlatformHandler } from '../app.mjs';
import { collectionCsv, fileManifest, signAttachments } from '../collections/exports.mjs';
import { memoryBlob, memoryGateway, testEnvironment } from './fixtures.mjs';
import reference from './collection-contract.json' with { type: 'json' };

const api = { ...collections, ...organizations };
for (const { case: name, operation, args, expected } of reference.examples) {
  test(name, () => assert.deepEqual(api[operation](...args), expected));
}

test('collection routes preserve status, headers, field presence and ordering', async t => {
  const origin = 'https://studev.test';
  const { env } = await testEnvironment();
  const store = memoryBlob();
  const handle = createPlatformHandler({
    getStore: () => store,
    getGateway: memoryGateway,
    now: () => Date.parse('2026-12-11T08:00:00Z'),
  });
  for (const { name, method, path, status, body } of reference.requests) {
    await t.test(name, async () => {
      const request = new Request(origin + '/api/platform' + path, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      const result = await handle({ request, env, eo: { clientIp: 'fixture' } });
      assert.equal(result.status, status);
      for (const [key, value] of Object.entries(reference.headers)) assert.equal(result.headers.get(key), value);
      assert.deepEqual(await result.json(), body);
    });
  }
});

test('historical field order, UTF-8 CSV bytes and authorized attachment selections', async () => {
  const item = { id: 'survey', name: 'Form', recipients: [] },
    text = { id: 'a', type: 'text', label: 'Answer' },
    old = { id: 'a', type: 'textarea', label: 'Answer' },
    attach = { id: 'f', type: 'file', label: 'File' };
  const round = { id: 'round1', label: 'Round', fields: [text, attach] };
  const record = {
    id: 's1',
    studentId: 'S001',
    studentName: 'X',
    fields: [old, attach],
    answers: { a: '=1+1' },
    status: 'rejected',
    late: true,
    review: { comment: 'x,"y"' },
    revision: 3,
    submittedAt: '2026-12-11T08:00:00.000Z',
    files: [{ id: 'f1', fieldId: 'f', name: 'essay.txt', size: 5, type: 'text/plain' }],
  };
  const r = collectionCsv(item, round, [record]);
  const bytes = Buffer.from(await r.arrayBuffer());
  const want =
    '\uFEFF"提交编号","学号","姓名","提交时间","状态","是否补交","审核说明","Answer（版本 1）","File","Answer（版本 2）"\r\n"s1","S001","X","2026-12-11T08:00:00.000Z","rejected","是","x,""y""","","essay.txt","\'=1+1"\r\n';
  assert.deepEqual(bytes, Buffer.from(want));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Disposition'), 'attachment; filename="studev-survey-round1.csv"');
  assert.equal(r.headers.get('content-type'), 'text/csv; charset=utf-8');
  const wantFile = {
    id: 'f1',
    fieldId: 'f',
    name: 'essay.txt',
    size: 5,
    type: 'text/plain',
    studentId: 'S001',
    studentName: 'X',
    submissionId: 's1',
    revision: 3,
    fieldLabel: 'File',
  };
  const publicShape = x => JSON.parse(JSON.stringify(x)); // omitted undefined values as on the wire
  assert.deepEqual(publicShape(fileManifest(item, round, [record], new Set())), [wantFile]);
  assert.deepEqual(publicShape(fileManifest(item, round, [record], new Set(['a']))), [
    { ...wantFile, answers: { a: '=1+1' } },
  ]);
  let calls = 0,
    select = revision => ({ id: 'f1', submissionId: 's1', revision });
  const sign = async (x, f, ttl) => {
    calls++;
    assert.equal(ttl, 600);
    return { url: 'memory:fixture' };
  };
  assert.throws(
    () => signAttachments(item, round, [record], [select(3), select(2)], sign),
    e => e.status === 409 && e.code === 'EXPORT_CHANGED',
  );
  assert.equal(calls, 0);
  assert.deepEqual(publicShape(await signAttachments(item, round, [record], [select(3)], sign)), [
    { ...select(3), download: { url: 'memory:fixture' } },
  ]);
});
