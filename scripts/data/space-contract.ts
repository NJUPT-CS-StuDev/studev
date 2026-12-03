import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CampusRelease, WayfindFormat } from '../../src/campus/world/release.ts';

export const SPACE_FILES = [
    'entities.json',
    'network.json',
    'model.json',
    'basemap.pmtiles',
    'models.json',
    'models.bin.gzip',
    'style.json',
] as const;

export function checkedWayfindFormat(format: unknown): WayfindFormat {
    if (format !== 'wayfind-graph/1' && format !== 'wayfind-graph/2') throw new Error('unsupported authored routing graph format');
    return format;
}

/** Older inventories did not advertise the graph format. A declared one
 * must describe the actual files before activating or staging a snapshot. */
export async function verifyGraphFiles(publicRoot: string, snapshot: CampusRelease): Promise<void> {
    if (snapshot.formats.wayfind === undefined) return;
    const expected = checkedWayfindFormat(snapshot.formats.wayfind);
    const prefix = snapshot.map_base + '/';
    const files = snapshot.all?.filter(path => typeof path === 'string' && path.startsWith(prefix)
        && /^[^./\\][^/\\]*\/network\.json$/.test(path.slice(prefix.length))) ?? [];
    if (!files.length) throw new Error('snapshot has no routing graph for its declared format');
    for (const file of files) {
        const graph: { format?: unknown } = JSON.parse(await readFile(join(publicRoot, file), 'utf8'));
        if (graph.format !== expected) throw new Error(`routing graph does not match declared format ${expected}: ${file}`);
    }
}
