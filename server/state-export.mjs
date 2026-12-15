// Node-only capability. Do not register this handler on the edge or as an identity/session role.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { liveAttachments } from './collections/attachments.mjs';
import { collectionKeys } from './collections/records.mjs';
import { createRepository } from './store.mjs';
import { AppError, fail, response } from './common.mjs';

const ROOT = 'platform-v1/';
export const EXPORT_LIMITS = Object.freeze({ keys: 32, recordBytes: 2 * 1024 ** 2, pageBytes: 3 * 1024 ** 2, ms: 90_000 });
const maxCursor = 4096;
const clock = () => performance.now();
const invalid = () => fail(400, 'INVALID_CURSOR', 'Invalid export cursor.');
const changed = () => fail(409, 'EXPORT_CHANGED', 'Records changed during export. Restart the snapshot.');
const upstream = () => fail(503, 'EXPORT_UNAVAILABLE', 'The record store did not return a valid export page.');
const timeout = () => new AppError(504, 'EXPORT_DEADLINE', 'The export page exceeded its time budget.');
const hash = data => createHash('sha256').update(data).digest('hex');
const tag = etag => typeof etag === 'string' ? etag.replaceAll('&quot;', '"').replace(/^"([^"]+)"$/, '$1') : '';
const validKey = key => typeof key === 'string' && key.startsWith(ROOT) && key.length > ROOT.length &&
  key.length <= ROOT.length + 520 && !key.includes('..') && !/[\x00-\x1f\x7f\\%]/.test(key) &&
  !key.split('/').some(segment => !segment || segment === '.'); // reject keys the SDK/URL may normalize before GET

function authorize(request, env) {
  if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Export is read-only.');
  if (['origin', 'cookie', 'sec-fetch-site'].some(name => request.headers.has(name))) {
    fail(403, 'EXPORT_SCOPE_REQUIRED', 'A dedicated machine credential is required.');
  }
  const expected = env.PLATFORM_STATE_EXPORT_TOKEN_SHA256;
  if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected) ||
      typeof env.PLATFORM_SESSION_SECRET !== 'string' || env.PLATFORM_SESSION_SECRET.length < 32) {
    fail(503, 'EXPORT_NOT_CONFIGURED', 'Export is disabled.');
  }
  const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') || '');
  if (!bearer) fail(401, 'EXPORT_CREDENTIAL_REQUIRED', 'A dedicated machine credential is required.');
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash(bearer[1]), 'hex'))) {
    fail(403, 'EXPORT_SCOPE_REQUIRED', 'The credential has no export scope.');
  }
}

// The provider marker can contain private record names. Authenticate AND encrypt before it enters URLs/access logs.
function cursors(secret, scope) {
  const key = createHmac('sha256', secret).update('studev/state:export/v1/cursor/' + scope).digest();
  return {
    seal(marker, offset, prefixHash) {
      const input = Buffer.from(JSON.stringify([marker, offset, prefixHash]));
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      const bytes = Buffer.concat([iv, cipher.update(input), cipher.final(), cipher.getAuthTag()]).toString('base64url');
      if (bytes.length > maxCursor) upstream();
      return bytes;
    },
    open(text) {
      if (text === null) return [null, 0, null];
      if (text.length > maxCursor || !/^[A-Za-z0-9_-]+$/.test(text)) invalid();
      try {
        const raw = Buffer.from(text, 'base64url');
        if (raw.length < 31 || raw.toString('base64url') !== text) invalid();
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(-16));
        const state = JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString());
        if (!Array.isArray(state) || state.length !== 3 || !(state[0] === null || typeof state[0] === 'string') ||
            !Number.isInteger(state[1]) || state[1] < 0 || state[1] >= EXPORT_LIMITS.keys ||
            !(state[1] === 0 ? state[2] === null : /^[a-f0-9]{64}$/.test(state[2]))) invalid();
        return state;
      } catch { invalid(); }
    },
  };
}

// The SDK has no AbortSignal option. Race each outstanding call, not the entire loop:
// after a deadline that call may settle, but it cannot start a second read or any write.
function budgeted(end, now) {
  return async operation => {
    const left = end - now();
    if (left <= 0) throw timeout();
    let timer;
    try {
      const result = await Promise.race([Promise.resolve().then(operation),
        new Promise((_, reject) => { timer = setTimeout(() => reject(timeout()), Math.ceil(left)); })]);
      if (now() > end) throw timeout();
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      upstream();
    } finally { clearTimeout(timer); }
  };
}
function meta(m, etag) {
  if (!m || !tag(m.etag) || tag(m.etag) !== tag(etag)) changed();
  const length = m.headers?.['content-length'];
  if (typeof length !== 'string' || !/^(0|[1-9]\d*)$/.test(length) || !Number.isSafeInteger(Number(length))) upstream();
  if (Number(length) > EXPORT_LIMITS.recordBytes) fail(413, 'RECORD_TOO_LARGE', 'A record exceeds the export limit.');
  return Number(length);
}
const prefixHash = (entries, length) => hash(JSON.stringify(entries.slice(0, length).map(e => [e.key, tag(e.etag)])));

// Head names are immutable. A changed or deleted submission between pages
// invalidates the entire manifest before the client starts copying objects.
async function attachmentPage(repo, cursor, marker, call) {
  const tips = await call(() => repo.heads(collectionKeys.submissions));
  const ordered = [...tips].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const revision = hash(JSON.stringify(ordered.map(([, tip]) => [tip.key, tip.etag])));
  let start = 0;
  if (marker) {
    const [known, position] = marker.split(':');
    start = Number(position);
    if (known !== revision || !Number.isSafeInteger(start) || start <= 0 || start >= ordered.length) changed();
  }
  const end = start + EXPORT_LIMITS.keys;
  const records = await call(() => liveAttachments(repo, ordered.slice(start, end)));
  const nextCursor = end < ordered.length ? cursor.seal(revision + ':' + end, 0, null) : null;
  return response({ version: 1, records, nextCursor });
}

export async function exportState(request, env, openStore, now = clock) {
  authorize(request, env);
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some(key => key !== 'cursor') || params.getAll('cursor').length > 1) invalid();
  const scope = new URL(request.url).pathname.replace(/\/+$/, '').split('/').at(-1);
  const cursor = cursors(env.PLATFORM_SESSION_SECRET, scope);
  const [marker, offset, seen] = cursor.open(params.get('cursor'));
  const store = openStore(), end = now() + EXPORT_LIMITS.ms, call = budgeted(end, now);
  if (scope === 'attachments') {
    const repo = createRepository(store, { secret: env.PLATFORM_SESSION_SECRET });
    return attachmentPage(repo, cursor, marker, call);
  }
  const result = await call(() => store.list({ prefix: ROOT, consistency: 'strong', paginate: false,
    limit: EXPORT_LIMITS.keys, ...(marker ? { cursor: marker } : {}) }));
  if (!Array.isArray(result?.blobs) || result.blobs.length > EXPORT_LIMITS.keys || result.directories?.length ||
      (result.cursor !== undefined && (typeof result.cursor !== 'string' || !result.cursor ||
        result.cursor.length > 2200 || result.cursor === marker || !result.blobs.length))) upstream();
  const entries = result.blobs;
  const keys = new Set();
  for (const entry of entries) {
    if (!validKey(entry?.key) || !tag(entry.etag) || keys.has(entry.key)) upstream();
    keys.add(entry.key);
  }
  if (offset && (offset >= entries.length || prefixHash(entries, offset) !== seen)) changed();

  let index = offset, bytes = maxCursor + 128;
  const records = [];
  for (; index < entries.length; index++) {
    if (records.length && end - now() < 12_000) break;
    const { key, etag } = entries[index];
    // A student's opt-in schedule is removable across devices. Never carry
    // old copies into the operator's independent backup retention window.
    if (key.startsWith(ROOT + 'personal/')) continue;
    const head = () => store.getMetadata(key, { consistency: 'strong' });
    const length = meta(await call(head), etag);
    const wire = Buffer.byteLength(JSON.stringify({ key, data: '', sha256: '0'.repeat(64) })) + 1 + 4 * Math.ceil(length / 3);
    if (records.length && bytes + wire > EXPORT_LIMITS.pageBytes) break;
    if (bytes + wire > EXPORT_LIMITS.pageBytes) fail(413, 'RECORD_TOO_LARGE', 'A record exceeds the export limit.');
    const raw = await call(() => store.get(key, { type: 'arrayBuffer', consistency: 'strong' }));
    if (!(raw instanceof ArrayBuffer) || raw.byteLength !== length || meta(await call(head), etag) !== length) changed();
    const data = Buffer.from(raw);
    records.push({ key, data: data.toString('base64'), sha256: hash(data) });
    bytes += wire;
  }
  const nextCursor = index < entries.length ? cursor.seal(marker, index, prefixHash(entries, index)) :
    result.cursor ? cursor.seal(result.cursor, 0, null) : null;
  const out = response({ version: 1, records, nextCursor });
  if (now() > end) throw timeout();
  return out;
}
