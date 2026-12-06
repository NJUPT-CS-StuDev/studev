import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../server/crypto.mjs';
import { objectGateway } from '../server/storage.mjs';

test('current password hashes verify without changing the stored credential format', async () => {
  const encoded = await hashPassword('synthetic-password-only', 'a'.repeat(32));
  assert.equal(await verifyPassword('synthetic-password-only', encoded), true);
  assert.equal(await verifyPassword('wrong-password', encoded), false);
  assert.equal(await verifyPassword('synthetic-password-only', 'invalid'), false);
});

test('attachment signing binds a PUT to its size, type and MD5, and downloads to the ETag', async () => {
  const gateway = objectGateway({ endpoint: 'https://s3.test', region: 'us-east-1', bucket: 'test-bucket', accessKeyId: 'synthetic-key', secretAccessKey: 'synthetic-secret' });
  const record = { objectKey: 'studev-submissions/platform/form/final/file', finalObjectKey: 'studev-submissions/platform/form/final/file', fileName: '资料.txt', contentType: 'text/plain', fileSize: 1024, contentMd5: '1B2M2Y8AsgTpgAmY7PhCfg==' };
  const upload = await gateway.presignUpload(record, 60);
  assert.equal(new URL(upload.url).searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-md5;content-type;host');
  assert.deepEqual(upload.headers, { 'Content-Type': 'text/plain', 'Content-MD5': '1B2M2Y8AsgTpgAmY7PhCfg==' });
  const download = await gateway.presignDownload(record, '"etag"', 60);
  const url = new URL(download.url);
  assert.equal(url.pathname, `/test-bucket/${record.finalObjectKey}`);
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host;if-match');
  assert.match(url.searchParams.get('response-content-disposition'), /^attachment;/);
  assert.equal(url.searchParams.get('response-content-type'), 'application/octet-stream');
  assert.equal(download.headers['If-Match'], '"etag"');
});

test('a dropped connection or a 5xx from storage is asked again, and any other answer is final', async (t) => {
  const config = { endpoint: 'https://s3.test', region: 'us-east-1', bucket: 'test-bucket', accessKeyId: 'synthetic-key', secretAccessKey: 'synthetic-secret' };
  const answers = [];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    const next = answers.shift();
    if (next === 'drop') throw new TypeError('fetch failed');
    return new Response(null, { status: next, headers: { 'content-length': '3', etag: '"e"' } });
  });
  const gateway = objectGateway(config, Date.now, [0, 0]);

  answers.push('drop', 503, 200);
  assert.deepEqual(await gateway.head('k'), { size: 3, etag: '"e"', contentType: null });
  assert.equal(calls, 3);

  calls = 0; answers.push(500, 500, 500);
  await assert.rejects(gateway.delete('k'), { status: 500 });
  assert.equal(calls, 3);

  calls = 0; answers.push(403);
  await assert.rejects(gateway.delete('k'), { status: 403 });
  assert.equal(calls, 1);

  calls = 0; answers.push(404);
  assert.equal(await gateway.head('k'), null);
  assert.equal(calls, 1);
});
