// Install a prepared campus site through the production reader over loopback.
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { CAMPUS_RELEASE_V5_PATH as entry } from '../../web/campus/world/release.ts';
import { pullSnapshot } from './pull.ts';
import { v5Inventory } from './channel-v5.ts';
import { verifyGraphFiles } from './space-contract.ts';
import { verifyVersionedTwin } from './twin.ts';

if (process.argv.length !== 3) {
    throw new Error('Usage: node scripts/data/local-v5.mjs /path/to/site');
}
const repo = await realpath(process.cwd());
const stage = await realpath(resolve(process.argv[2]));
async function localFile(path) {
    const file = join(stage, path.slice(1));
    const info = await lstat(file);
    const resolved = await realpath(file);
    const inside = relative(stage, resolved);
    if (!info.isFile() || resolved !== file || inside === '..' || inside.startsWith('..' + sep)) {
        throw new Error(`not an exact regular file inside the prepared stage: ${path}`);
    }
    return { file, size: info.size };
}

const release = JSON.parse(await readFile((await localFile(entry)).file, 'utf8'));
const assets = new Map();
for (const path of [entry, ...v5Inventory(release)]) assets.set(path, await localFile(path));
await verifyVersionedTwin(stage, release.twin);
await verifyGraphFiles(stage, release);

const server = createServer(async (request, response) => {
    try {
        const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
        const file = request.method === 'GET' && assets.get(path);
        if (!file) { response.writeHead(404).end(); return; }
        response.writeHead(200, {
            'Content-Length': file.size,
            'Content-Type': path.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        });
        await pipeline(createReadStream(file.file), response);
    } catch {
        if (!response.headersSent) response.writeHead(400);
        response.destroy();
    }
});
try {
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const { port } = server.address();
    await pullSnapshot(`http://127.0.0.1:${port}${entry}`, repo, 0);
} finally {
    server.closeAllConnections();
    await new Promise(done => server.close(() => done()));
}
