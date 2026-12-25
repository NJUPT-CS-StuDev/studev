// Hash the exact web build and server inputs before Makers packages them. An identical build can reuse production.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const roots = ['dist', 'edge-functions', 'cloud-functions', '.server-build/edge.mjs', '.server-build/node.mjs', 'edgeone.json'];
const files = [];
async function walk(path) {
    let entries;
    try { entries = await readdir(path, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOTDIR') { files.push(path); return; } throw error; }
    for (const entry of entries) await walk(join(path, entry.name));
}
for (const root of roots) await walk(root);
const hash = createHash('sha256');
for (const file of files.map(file => relative('.', file).replaceAll('\\', '/')).filter(file => file !== 'dist/deployment.txt').sort()) {
    hash.update(file + '\0').update(await readFile(file)).update('\0');
}
const id = hash.digest('hex');
if (process.argv.includes('--write')) await writeFile('dist/deployment.txt', id + '\n');
console.log(id);
