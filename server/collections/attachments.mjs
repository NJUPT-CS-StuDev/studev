import { fail } from '../common.mjs';
import { storagePrefix } from '../storage.mjs';
import { collectionId, mapConcurrent, submissionId } from './records.mjs';

const strongETag = (value) => typeof value === 'string' && /^"[^"\r\n]+"$/.test(value);

export function roundObjectPrefix({ itemId, roundId }) {
  return `${storagePrefix}collection/${itemId}/${roundId}/`;
}

export function ownsFinalObject(file, prefix) {
  if (!file.objectKey?.startsWith(prefix)) return false;
  const parts = file.objectKey.slice(prefix.length).split('/');
  return parts.length === 3 && parts[1] === file.id && parts.every((part) => submissionId.test(part));
}

export function archivedFile(record, file) {
  if (!file || !ownsFinalObject(file, roundObjectPrefix(record) + 'final/') || !strongETag(file.etag)) {
    fail(409, 'OBJECT_CHANGED', '附件归档信息无效。');
  }
  return file;
}

// One effective revision per submission, chosen by the same repository
// operation that powers the board. No answers, names or signed URLs leave.
export async function liveAttachments(repo, heads) {
  const batches = await mapConcurrent(heads, 8, async ([key, tip]) => {
    const [item, round, id, ...tail] = key.split('/');
    const record = await repo.readRevision(tip);
    if (tail.length || !collectionId.test(item) || !collectionId.test(round) || !submissionId.test(id) ||
        !Number.isSafeInteger(record?.revision) || record.revision < 1 ||
        !tip.key.endsWith('/' + String(record.revision).padStart(8, '0') + '.json')) {
      fail(409, 'EXPORT_CHANGED', 'Submission snapshot is invalid.');
    }
    if (record.deleted === true) return [];
    if ((record.deleted !== undefined && record.deleted !== false) || record.itemId !== item || record.roundId !== round ||
        record.id !== id || !Array.isArray(record.files) || record.files.length > 10) {
      fail(409, 'EXPORT_CHANGED', 'Submission metadata is inconsistent.');
    }
    return record.files.map(file => {
      const { id, objectKey, size, type, etag } = archivedFile(record, file);
      if (!Number.isSafeInteger(size) || size < 1 || typeof type !== 'string') {
        fail(409, 'OBJECT_CHANGED', 'Attachment metadata is incomplete.');
      }
      return { id, objectKey, size, type, etag };
    });
  });
  return batches.flat();
}
