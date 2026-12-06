import { createHash, randomUUID } from 'node:crypto';
import { hashPassword } from '../server/crypto.mjs';

export function memoryBlob() {
  const values = new Map();
  return {
    values,
    async get(key, options) {
      const value = values.get(key);
      if (value === undefined) return null;
      if (options?.type === 'arrayBuffer') return Buffer.from(JSON.stringify(value));
      return structuredClone(value);
    },
    async setJSON(key, value, options) {
      if (options?.onlyIfNew && values.has(key)) throw Object.assign(new Error('conditional write failed'), { code: 'PRECONDITION_FAILED' });
      values.set(key, structuredClone(value));
    },
    async delete(key) { values.delete(key); },
    async list({ prefix = '' }) { return { blobs: [...values.keys()].filter((key) => key.startsWith(prefix)).sort().map((key) => ({ key })) }; },
  };
}
/** An attachment as a page declares it: the bytes' size and base64 MD5, which its signed upload is bound to. */
export function declaredFile(fieldId, name, content, type = 'text/plain') {
  const body = Buffer.from(content);
  return { fieldId, name, size: body.length, type, md5: createHash('md5').update(body).digest('base64') };
}
export function memoryGateway(endpoint = 'https://fgws3-ocloud.ihep.ac.cn') {
  const objects = new Map(), uploads = [];
  return {
    objects, uploads,
    // Like storage given a signed Content-MD5, an upload of any other bytes is refused and writes nothing.
    upload(record, bytes) {
      const body = Buffer.from(bytes), md5 = createHash('md5').update(body).digest();
      if (record.contentMd5 && record.contentMd5 !== md5.toString('base64')) throw Object.assign(new Error('BadDigest'), { status: 400 });
      objects.set(record.objectKey, { size: body.length, etag: `"${md5.toString('hex')}"`, contentType: record.contentType, body });
    },
    async presignUpload(record) {
      uploads.push(structuredClone(record));
      return { url: endpoint + '/test-only-not-a-real-signed-url', method: 'PUT', headers: { 'Content-Type': record.contentType, 'Content-MD5': record.contentMd5 }, expiresAt: Date.now() + 300000 };
    },
    async head(key) { const result = objects.get(key); return result ? { size: result.size, etag: result.etag, contentType: result.contentType } : null; },
    async read(key) { const result = objects.get(key); if (!result) throw Object.assign(new Error('not found'), { status: 404 }); return Buffer.from(result.body); },
    async write(key, bytes, contentType, partSize) {
      this.upload({ objectKey: key, contentType }, bytes);
      if (!partSize) return;
      // A multipart upload's ETag, as S3 forms it: the MD5 of the parts' MD5s, then the part count.
      const md5 = (data) => createHash('md5').update(data).digest();
      const parts = Array.from({ length: Math.ceil(bytes.length / partSize) }, (_, index) => md5(bytes.subarray(index * partSize, (index + 1) * partSize)));
      objects.get(key).etag = `"${md5(Buffer.concat(parts)).toString('hex')}-${parts.length}"`;
    },
    async delete(key) { objects.delete(key); },
    async presignDownload(record, etag) { return { url: endpoint + '/test-only-download', headers: { 'If-Match': etag }, fileName: record.fileName, expiresAt: Date.now() + 60000 }; },
  };
}
export async function testEnvironment() {
  // Fictional test identifiers; never connected to real QQ/mail services.
  const password = 'Test-password-only-123456';
  return {
    password,
    env: {
      PLATFORM_ENABLED: 'true', PLATFORM_ORIGIN: 'https://studev.test',
      PLATFORM_SESSION_SECRET: 'test-session-secret-'.repeat(3),
      PLATFORM_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      PLATFORM_OWNER_QQ: '100001', PLATFORM_OWNER_STUDENT_ID: 'TESTOWNER01', PLATFORM_OWNER_REAL_NAME: '测试所有者', PLATFORM_OWNER_NICKNAME: '测试所有者',
      PLATFORM_OWNER_PASSWORD_HASH: await hashPassword(password),
      STORAGE_OSCA_ACCESS_KEY_ID: 'test-only-osca-ak', STORAGE_OSCA_SECRET_ACCESS_KEY: 'test-only-osca-secret',
      STORAGE_R2_ACCESS_KEY_ID: 'test-only-r2-ak', STORAGE_R2_SECRET_ACCESS_KEY: 'test-only-r2-secret',
    },
  };
}
export function requestClient(handle, env) {
  let cookie = '', csrf = '';
  const deviceId = randomUUID();
  const cookies = new Map();
  return {
    get cookie() { return cookie; }, get csrf() { return csrf; },
    async call(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
      if (['/auth/login', '/auth/refresh'].includes(path)) body = { deviceId, deviceName: '测试浏览器', ...body };
      const request = new Request('https://studev.test/api/platform' + path, {
        method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method === 'POST' ? { Origin: 'https://studev.test', 'X-CSRF-Token': csrf } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const background = [];
      const result = await handle({ request, env, eo: { clientIp: 'test-client' }, waitUntil: (job) => background.push(job) });
      await Promise.all(background);
      for (const setCookie of result.headers.getSetCookie()) { const pair = setCookie.split(';')[0]; cookies.set(pair.split('=')[0], pair); }
      cookie = [...cookies.values()].join('; ');
      const value = raw ? await result.text() : await result.json(); if (value.csrfToken) csrf = value.csrfToken;
      return { status: result.status, body: value };
    },
  };
}
