// Moves every form attachment from one object store that product.json names to another, before storage.store changes.
// node scripts/platform/move-attachments.mjs <from> <to>
// Needs EDGEONE_API_TOKEN (to read the submission records) and both stores' STORAGE_<ID>_ACCESS_KEY_ID and
// STORAGE_<ID>_SECRET_ACCESS_KEY. It only copies; running it again finishes what an earlier run left.
import { randomBytes } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';
import { moveAttachments } from '../../src/platform/server/collections/attachments.mjs';
import { objectGateway, objectStore } from '../../src/platform/server/storage.mjs';
import { createRepository } from '../../src/platform/server/store.mjs';

const [from, to] = process.argv.slice(2);
if (!from || !to || from === to) throw new Error('Usage: node scripts/platform/move-attachments.mjs <from> <to>');
if (!process.env.EDGEONE_API_TOKEN) throw new Error('Set EDGEONE_API_TOKEN to read the submission records.');
const blob = getStore({ name: 'studev-collections', projectId: 'makers-y6jpnwm3oqfa', token: process.env.EDGEONE_API_TOKEN, consistency: 'strong' });
// Reading revisions needs no secret; the repository only demands one.
const repo = createRepository(blob, { secret: randomBytes(32).toString('base64url') });
let shown = 0;
const report = await moveAttachments(repo, objectGateway(objectStore(process.env, from)), objectGateway(objectStore(process.env, to)), {
  progress({ files, present, moved, failed }) {
    const done = present + moved + failed.length;
    if (done - shown >= 50 || done === files) { shown = done; console.error(`${done}/${files} (${moved} moved, ${present} already there, ${failed.length} failed)`); }
  },
});
console.log(JSON.stringify(report, null, 2));
if (report.failed.length) process.exitCode = 1;
