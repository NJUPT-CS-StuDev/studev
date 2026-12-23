import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const top = new Set(['README.md', 'README.en.md', 'SECURITY.md', 'android/README.md', 'cli/README.md']);
const collection = /^web\/content\/(?:about|history|develop|life|study)\/(?:[^/]+\/)*[^/]+\.(?:md|mdx)$/;

const previewQaFolder = /^scripts\/world\/preview-012\//i;
const previewPublicInputs = new Set([
  'scripts/world/preview-012/collision-probe.mjs',
  'scripts/world/preview-012/review-lock.json',
]);

export function rejectedDocs(paths) {
  return paths.filter(p =>
    (previewQaFolder.test(p) && !previewPublicInputs.has(p)) || /(?:^|\/)docs\//i.test(p) || (/\.mdx?$/i.test(p) && !top.has(p) && !collection.test(p)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).split('\0');
  const attempt = rejectedDocs(tracked);
  if (attempt.length) {
    console.error('Unexpected tracked documentation or preview QA evidence; move internal material to private storage or review the public allowlist.');
    // The unreviewed paths themselves need not appear in public job logs.
    process.exitCode = 1;
  }
}
