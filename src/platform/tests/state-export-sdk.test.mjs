import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('real edge → signed Node → pinned Blob SDK reads raw paginated XML/HTTP fixture with no network fallback', () => {
  const receipt = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./helpers/state-export-transport.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 10_000,
    // Replacement, not an overlay: test credentials only, never import user/cloud provider secrets.
    env: { PAGES_PROJECT_ID: 'project', PAGES_BLOB_DEPLOY_CREDENTIAL: 'synthetic-only' },
  }));
  assert.deepEqual(receipt.pages, [32, 3]); assert.equal(receipt.records, 35); assert.equal(receipt.bytes, 175);
  assert.equal(receipt.trace.writes + receipt.trace.unexpected, 0);
});
