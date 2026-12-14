// Resolve immutable inputs before restoring their independent build caches.
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import product from '../../product.json' with { type: 'json' };
import manifest from '../../package.json' with { type: 'json' };
import { publishedV5Snapshot } from './channel-v5.ts';

async function latest(repo: string) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('invalid release repository');
    const token = process.env.DATA_TOKEN;
    if (!token) {
        const result = spawnSync('gh', ['api', 'repos/' + repo + '/releases/latest', '--jq', '.tag_name'], { encoding: 'utf8' });
        if (result.status !== 0) throw new Error(`reading ${repo} release failed`);
        return result.stdout.trim();
    }
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`reading ${repo} release failed (${response.status})`);
    return (await response.json() as { tag_name: string }).tag_name;
}
const [map, knowledge, data, previous] = await Promise.all([
    latest(process.env.MAP_REPOSITORY || 'hicancan/njupt-map'), latest(process.env.KNOWLEDGE_REPOSITORY || 'hicancan/njupt-knowledge'),
    latest(process.env.DATA_REPOSITORY || (() => { throw new Error('DATA_REPOSITORY is required'); })()),
    publishedV5Snapshot(product.campusOrigin),
]);
// The kernels that make derived files from the releases, by the release tag the dependencies pin: a new kernel makes
// its files anew.
const kernel = (name: 'docstream' | 'wasm-search') => /\/releases\/download\/v([^/]+)\//.exec(manifest.dependencies[name])?.[1] ?? (() => { throw new Error(`${name} must be pinned to a release`); })();
const values = {
    map, knowledge: knowledge.replace(/^knowledge-/, ''), data: data.replace(/^data-/, ''),
    docstream: kernel('docstream'), wasm_search: kernel('wasm-search'),
    previous_map: previous.map_base.split('/').at(-1)!, previous_search: previous.search_base.split('/').at(-1)!,
};
await mkdir('src/data', { recursive: true });
await writeFile('src/data/campus-release.json', JSON.stringify(previous));
for (const [name, value] of Object.entries(values)) {
    if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error(`unexpected ${name} release name`);
    console.log(`${name}=${value}`);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
