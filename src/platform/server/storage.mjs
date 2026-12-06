import { getStore } from '@edgeone/pages-blob';
import product from '../../../product.json' with { type: 'json' };
import { fail } from './common.mjs';
import { digest, hex, hmac } from './crypto.mjs';

export function metadataStore() {
  return getStore({ name: 'studev-collections', consistency: 'strong' });
}

// Attachments live in one S3-compatible object store at a time. product.json names the stores the platform can use
// (endpoint, bucket, region) and the current one; a store's credentials are STORAGE_<ID>_ACCESS_KEY_ID and
// STORAGE_<ID>_SECRET_ACCESS_KEY. Changing stores moves every attachment first (scripts/platform/move-attachments.mjs),
// then changes storage.store.
export const storagePrefix = 'studev-submissions/';
export const currentStore = product.storage.store;

export function objectStore(env, id = currentStore) {
  const store = Object.hasOwn(product.storage.stores, id) ? product.storage.stores[id] : null;
  const name = `STORAGE_${String(id).toUpperCase()}_`;
  const accessKeyId = env[name + 'ACCESS_KEY_ID'], secretAccessKey = env[name + 'SECRET_ACCESS_KEY'];
  if (!store || typeof accessKeyId !== 'string' || !accessKeyId || typeof secretAccessKey !== 'string' || !secretAccessKey) {
    fail(503, 'NOT_CONFIGURED', '文件存储尚未配置。');
  }
  return { ...store, accessKeyId, secretAccessKey };
}

// S3 Signature Version 4 over fetch: query-signed URLs the browser uses directly, and header-signed requests the
// platform makes itself. Stores are addressed path-style (/bucket/key).
const UNSIGNED = 'UNSIGNED-PAYLOAD';
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
const stamp = (time) => new Date(time).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function objectGateway(config, now = Date.now, retries = [300, 1000]) {
  const origin = new URL(config.endpoint);
  const objectUrl = (key) => new URL(`/${encode(config.bucket)}/${key.split('/').map(encode).join('/')}`, origin);
  function signature(method, url, headers, signedHeaders, datetime, payload) {
    const date = datetime.slice(0, 8), scope = `${date}/${config.region}/s3/aws4_request`;
    const query = [...url.searchParams].map(([k, v]) => [encode(k), encode(v)]).sort(([a, x], [b, y]) => a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0)
      .map(([k, v]) => `${k}=${v}`).join('&');
    const canonical = [method, url.pathname, query, signedHeaders.map((name) => `${name}:${String(headers[name]).trim()}\n`).join(''), signedHeaders.join(';'), payload].join('\n');
    const key = ['s3', 'aws4_request'].reduce((k, part) => hmac(k, part), hmac(hmac('AWS4' + config.secretAccessKey, date), config.region));
    return { scope, value: hex(hmac(key, ['AWS4-HMAC-SHA256', datetime, scope, digest(canonical)].join('\n'))) };
  }
  function presign(method, key, expiresIn, headers = {}, query = {}) {
    const url = objectUrl(key), datetime = stamp(now());
    const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), host: url.host };
    const signedHeaders = Object.keys(all).sort();
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
    url.searchParams.set('X-Amz-Content-Sha256', UNSIGNED);
    url.searchParams.set('X-Amz-Credential', `${config.accessKeyId}/${datetime.slice(0, 8)}/${config.region}/s3/aws4_request`);
    url.searchParams.set('X-Amz-Date', datetime);
    url.searchParams.set('X-Amz-Expires', String(expiresIn));
    url.searchParams.set('X-Amz-SignedHeaders', signedHeaders.join(';'));
    url.searchParams.set('X-Amz-Signature', signature(method, url, all, signedHeaders, datetime, UNSIGNED).value);
    return url.href;
  }
  // Every request the platform makes repeats safely (the same bytes, the same copy, the same deletion), so a dropped
  // connection or a 5xx/429 is asked again before it fails the caller; any other answer is final.
  async function send(method, key, headers = {}, signal, body, query = {}) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await sendOnce(method, key, headers, signal, body, query);
      } catch (error) {
        const transient = !error.status || error.status === 429 || error.status >= 500;
        if (!transient || signal?.aborted || attempt >= retries.length + 1) throw error;
        await new Promise((resume) => setTimeout(resume, retries[attempt - 1]));
      }
    }
  }
  async function sendOnce(method, key, headers, signal, body, query) {
    const url = objectUrl(key), datetime = stamp(now());
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const all = { ...headers, host: url.host, 'x-amz-content-sha256': UNSIGNED, 'x-amz-date': datetime };
    const signedHeaders = Object.keys(all).sort();
    const { scope, value } = signature(method, url, all, signedHeaders, datetime, UNSIGNED);
    const { host, ...sent } = all;
    const response = await fetch(url, { method, signal, body, headers: {
      ...sent, 'accept-encoding': 'identity',
      authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders.join(';')}, Signature=${value}`,
    } });
    if (method === 'HEAD' && response.status === 404) return null;
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error(`Object storage answered ${response.status}`), { name: 'ObjectStorageError', status: response.status });
    }
    return response;
  }
  return {
    async presignUpload(record, expiresIn) {
      return {
        url: presign('PUT', record.objectKey, expiresIn, { 'Content-Type': record.contentType, 'Content-Length': record.fileSize }, { 'x-id': 'PutObject' }),
        method: 'PUT', headers: { 'Content-Type': record.contentType },
        expiresAt: now() + expiresIn * 1000,
      };
    },
    // OSCA's public gateway otherwise may describe a gzip representation with a weak ETag; send() asks for identity.
    async head(objectKey) {
      const response = await send('HEAD', objectKey);
      return response && { size: Number(response.headers.get('content-length')), etag: response.headers.get('etag'), contentType: response.headers.get('content-type') };
    },
    // OSCA ignores x-amz-copy-source-if-match (measured 2026-12-03), so callers verify the copy they made.
    async copy(sourceObjectKey, finalObjectKey) {
      const source = `${config.bucket}/${sourceObjectKey}`.split('/').map(encodeURIComponent).join('/');
      await send('PUT', finalObjectKey, { 'x-amz-copy-source': source, 'x-amz-metadata-directive': 'COPY' });
    },
    // Whole objects, for moving attachments between stores; an attachment is at most a few megabytes.
    async read(objectKey) {
      return Buffer.from(await (await send('GET', objectKey)).arrayBuffer());
    },
    // With partSize, the object is written in parts of that size, so its ETag is the one a multipart upload made.
    async write(objectKey, bytes, contentType, partSize) {
      if (!partSize) {
        await send('PUT', objectKey, { 'content-type': contentType, 'content-length': String(bytes.length) }, undefined, bytes);
        return;
      }
      const created = await (await send('POST', objectKey, { 'content-type': contentType }, undefined, undefined, { uploads: '' })).text();
      const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(created)?.[1];
      if (!uploadId) throw new Error('Object storage started no multipart upload');
      const parts = [];
      for (let number = 1, start = 0; start < bytes.length; number++, start += partSize) {
        const part = bytes.subarray(start, start + partSize);
        const response = await send('PUT', objectKey, { 'content-length': String(part.length) }, undefined, part, { partNumber: String(number), uploadId });
        parts.push(`<Part><PartNumber>${number}</PartNumber><ETag>${response.headers.get('etag')}</ETag></Part>`);
      }
      await send('POST', objectKey, {}, undefined, `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`, { uploadId });
    },
    async delete(objectKey, abortSignal) {
      await send('DELETE', objectKey, {}, abortSignal);
    },
    async presignDownload(record, etag, expiresIn) {
      const fallbackName = record.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '_');
      const contentDisposition = `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(record.fileName).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`;
      return {
        url: presign('GET', record.finalObjectKey, expiresIn, { 'If-Match': etag }, { 'response-content-disposition': contentDisposition, 'response-content-type': 'application/octet-stream', 'x-id': 'GetObject' }),
        method: 'GET', headers: { 'If-Match': etag }, fileName: record.fileName,
        expiresAt: now() + expiresIn * 1000,
      };
    },
  };
}
