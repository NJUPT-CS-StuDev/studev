// Local development only. No platform credentials, network or file overwrites.
import { open } from 'node:fs/promises';
import { memoryBlob } from '../../src/platform/tests/fixtures.mjs';

// Load the authenticated recovery output from "studev state restore --into-new"
// into precisely the Blob implementation used by the local platform tests.
// The caller supplies it as the fresh, isolated store for its test handler.
export async function recoveredStore(path) {
  const f = await open(path, 'r');
  try {
    const store = memoryBlob();
    let expected = null;
    for await (const line of f.readLines()) {
      const row = JSON.parse(line);
      if (expected === null) {
        if (row.format !== 'studev-local-blob' || row.version !== 1 ||
            !Number.isSafeInteger(row.records) || row.records < 0) throw Error('Invalid recovery header');
        expected = row.records;
        continue;
      }
      if (typeof row.key !== 'string' || !row.key.startsWith('platform-v1/') ||
          !Object.hasOwn(row, 'json')) throw Error('Invalid recovery record');
      await store.setJSON(row.key, row.json, { onlyIfNew: true });
    }
    if (expected === null || store.values.size !== expected) throw Error('Incomplete recovery');
    return store;
  } finally {
    await f.close();
  }
}
