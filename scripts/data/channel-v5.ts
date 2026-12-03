import { readsV5Formats } from '../../src/campus/world/formats.ts';
import { CAMPUS_RELEASE_V5_PATH, validV5Release, v5ResourcePaths, type CampusRelease } from '../../src/campus/world/release.ts';

export function v5Inventory(snapshot: CampusRelease): string[] {
    if (!validV5Release(snapshot) || !readsV5Formats(snapshot.formats)) throw new Error('v5 requires search, graph/2 and twin v2');
    return v5ResourcePaths(snapshot);
}

/** The explicit staging destination may be HTTPS or a local test server. */
export function v5Entry(value: string): string {
    const url = new URL(value);
    const local = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.pathname !== CAMPUS_RELEASE_V5_PATH
        || url.username || url.password || url.search || url.hash) throw new Error('expected an explicit campus v5 entry URL');
    return url.href;
}

/** A same-project complete replacement is never a default deployment path. */
export function v5PublishMode(args: string[]): 'prepare' | 'verify' {
    if (args.length === 1 && args[0] === '--prepare-only') return 'prepare';
    if (args.length === 1 && args[0] === '--verify-only') return 'verify';
    throw new Error('v5 publication is disabled: the legacy data site is a complete replacement. Use --prepare-only or --verify-only until the owner approves an isolated destination.');
}
