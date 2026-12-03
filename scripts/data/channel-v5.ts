import { readsV5Formats } from '../../src/campus/world/formats.ts';
import { validV5Release, type CampusRelease } from '../../src/campus/world/release.ts';

export function v5Inventory(snapshot: CampusRelease): string[] {
    if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('v5 requires the graph/2 and twin v2 channel');
    if (!Array.isArray(snapshot.all) || !snapshot.all.length || !Array.isArray(snapshot.core) || !snapshot.core.length) {
        throw new Error('the v5 campus release has no complete resource inventory');
    }
    const bases = [snapshot.base, snapshot.map_base, snapshot.knowledge_base, snapshot.search_base, snapshot.texts_base, snapshot.search_stable_base]
        .filter((base): base is string => Boolean(base));
    const unique = new Set<string>();
    for (const path of snapshot.all) {
        if (typeof path !== 'string' || !bases.some(base => path.startsWith(base + '/')) || path.includes('\\')
            || path.split('/').slice(1).some(part => !part || part === '.' || part === '..') || path.includes('\0') || unique.has(path)) {
            throw new Error(`invalid v5 resource path: ${path}`);
        }
        unique.add(path);
    }
    if (!snapshot.core.every(path => unique.has(path)) || !Object.values(snapshot.twin).every(asset => unique.has(asset.url))) {
        throw new Error('v5 inventory omitted a declared asset');
    }
    return [...unique];
}

/** A same-project complete replacement is never a default deployment path. */
export function v5PublishMode(args: string[]): 'prepare' | 'verify' {
    if (args.length === 1 && args[0] === '--prepare-only') return 'prepare';
    if (args.length === 1 && args[0] === '--verify-only') return 'verify';
    throw new Error('v5 publication is disabled: the legacy data site is a complete replacement. Use --prepare-only or --verify-only until the owner approves an isolated destination.');
}
