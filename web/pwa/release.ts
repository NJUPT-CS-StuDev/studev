import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import release from '../../.data/campus-release.json' with { type: 'json' };
import { bundledComponents, validV5Release, v5ResourcePaths } from '../campus/world/release.ts';
import { readsV5Formats } from '../campus/world/formats.ts';

interface PackagedFile { path: string; bytes: number }

async function files(directory: string, prefix: string, skip: string[] = []): Promise<PackagedFile[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    return (await Promise.all(entries.filter(entry => !skip.includes(entry.name)).map(async entry => entry.isDirectory()
        ? files(join(directory, entry.name), `${prefix}/${entry.name}`)
        : [{ path: `${prefix}/${entry.name}`, bytes: (await stat(join(directory, entry.name))).size }]))).flat();
}

/** Measures the independently versioned public components. Application metadata
 * belongs to app-release.json on the application host. */
export async function offlineRelease() {
    const snapshot: unknown = release;
    if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('the offline bundle requires v5 campus data');
    const publicRoot = join(process.cwd(), 'public');
    const components = bundledComponents(snapshot);
    const [data, ...others] = await Promise.all([
        files(join(publicRoot, snapshot.base), snapshot.base, Object.keys(components)),
        ...Object.values(components).flatMap(base => base ? [files(join(publicRoot, base), base)] : []),
    ]);
    const all = [data, ...others].flat();
    const map = all.filter(file => file.path.startsWith(snapshot.map_base + '/'));
    // A first offline import needs the same catalogues as a later recheck.
    // All of these paths name public facts. Personal documents never enter the cache.
    const paths = new Set(data.map(file => file.path));
    const facts = ['hours.json', 'calendar.json', 'rooms/index.json', 'morning-run.json'].map(name => `${snapshot.base}/${name}`);
    for (const entry of await readdir(join(publicRoot, snapshot.base, 'teaching'), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const teaching = `${snapshot.base}/teaching/${entry.name}`;
        const term = JSON.parse(await readFile(join(publicRoot, teaching, 'term.json'), 'utf8'));
        if (term.term !== entry.name) throw new Error(`wrong semester in ${teaching}`);
        facts.push(`${teaching}/term.json`, `${teaching}/periods.json`);
        if (term.observed_at !== null) facts.push(`${teaching}/classes.json`, `${teaching}/meetings.json`);
        for (const kind of ['exams', 'labs']) {
            const folder = `${snapshot.base}/${kind}/${entry.name}`;
            if (paths.has(`${folder}/index.json`)) facts.push(`${folder}/index.json`, `${folder}/${kind}.json`);
        }
    }
    if (!facts.includes(`${snapshot.base}/teaching/${snapshot.teaching}/term.json`)) throw new Error('the active semester is missing');
    const missing = facts.filter(path => !paths.has(path));
    if (missing.length) throw new Error(`missing offline facts: ${missing.join(', ')}`);
    const bundled = {
        ...snapshot, core: [...map.map(file => file.path), ...facts], all: all.map(file => file.path),
        bytes: all.reduce((sum, file) => sum + file.bytes, 0),
    };
    v5ResourcePaths(bundled);
    return bundled;
}
