import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CAMPUS_MAP_FILES, CAMPUS_MAP_ID, WAYFIND_FORMAT, type CampusRelease } from '../../src/campus/world/release.ts';

import { verifyInstalledGraphV5 } from './wayfind-v5.ts';

export const SPACE_FILES = CAMPUS_MAP_FILES;

export function checkedWayfindFormat(format: unknown): typeof WAYFIND_FORMAT {
    if (format !== WAYFIND_FORMAT) throw new Error(`the authored routing graph must use ${WAYFIND_FORMAT}`);
    return format;
}

/** The exact routing file must agree with the v5 release before activation. */
export async function verifyGraphFiles(publicRoot: string, snapshot: CampusRelease): Promise<void> {
    const expected = checkedWayfindFormat(snapshot.formats.wayfind);
    const file = `${snapshot.map_base}/${CAMPUS_MAP_ID}/network.json`;
    const source = await readFile(join(publicRoot, file), 'utf8');
    const graph: { format?: unknown } = JSON.parse(source);
    if (graph.format !== expected) throw new Error(`routing graph does not match declared format ${expected}: ${file}`);
    await verifyInstalledGraphV5(source);
}
