import { createHash } from 'node:crypto';
import { collectionKeys as keys, mapConcurrent } from './records.mjs';

const md5 = (bytes) => createHash('md5').update(bytes).digest();

/**
 * How bytes were written to have this ETag: in one piece ({ partSize: 0 }) when it is their MD5, or in parts when it is
 * a multipart ETag (the MD5 of the parts' MD5s, then -count) that some whole-MiB or whole-MB part size reproduces.
 * Null when the bytes are not what the ETag describes.
 */
export function writtenAs(bytes, etag) {
  const [, digest, count] = /^"([0-9a-f]{32})(?:-(\d+))?"$/.exec(etag) || [];
  if (!digest) return null;
  if (!count) return md5(bytes).toString('hex') === digest ? { partSize: 0 } : null;
  const parts = Number(count);
  if (parts === 1) return md5(md5(bytes)).toString('hex') === digest ? { partSize: bytes.length } : null;
  for (const unit of [1 << 20, 1e6]) {
    for (let size = Math.ceil(bytes.length / parts / unit) * unit; size * (parts - 1) < bytes.length; size += unit) {
      if (Math.ceil(bytes.length / size) !== parts) continue;
      const sums = Array.from({ length: parts }, (_, index) => md5(bytes.subarray(index * size, (index + 1) * size)));
      if (md5(Buffer.concat(sums)).toString('hex') === digest) return { partSize: size };
    }
  }
  return null;
}

/**
 * Copies every attachment that a submission's latest revision holds from one object store to another, at the same
 * key. An attachment counts as moved when the target holds it with the recorded size and ETag, which every signed
 * download is bound to; one already there is left alone, so a run that stops can simply run again. A source that
 * answers now and then is asked again before an attachment is given up on.
 */
export async function moveAttachments(repo, source, target, { attempts = 6, wait = (ms) => new Promise((resume) => setTimeout(resume, ms)), progress = () => {} } = {}) {
  const revisions = await mapConcurrent([...(await repo.heads(keys.submissions)).values()], 16, (tip) => repo.readRevision(tip));
  const files = revisions.flatMap((revision) => revision.files || []);
  const report = { files: files.length, present: 0, moved: 0, failed: [] };
  const holds = async (file) => {
    const head = await target.head(file.objectKey);
    return head?.size === file.size && head.etag === file.etag;
  };
  await mapConcurrent(files, 16, async (file) => {
    for (let attempt = 1; ; attempt++) {
      try {
        if (await holds(file)) { report.present++; break; }
        const bytes = await source.read(file.objectKey);
        if (bytes.length !== file.size) throw new Error(`size ${bytes.length}, recorded ${file.size}`);
        // Written the way the recorded ETag says, the copy has that ETag in the target too.
        const written = writtenAs(bytes, file.etag);
        if (!written) throw new Error(`content does not match the recorded ETag ${file.etag}`);
        await target.write(file.objectKey, bytes, file.type, written.partSize);
        if (!await holds(file)) throw new Error('the target does not hold the recorded ETag');
        report.moved++;
        break;
      } catch (error) {
        if (attempt >= attempts) { report.failed.push({ objectKey: file.objectKey, error: error.message }); break; }
        await wait(1000 * attempt);
      }
    }
    progress(report);
  });
  return report;
}
