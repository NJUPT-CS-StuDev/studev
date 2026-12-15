import { isDeepStrictEqual } from 'node:util';
import { readsV5Formats } from '../../web/campus/world/formats.ts';
import { CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer, resourceAt, validV5Release, v5ResourcePaths, type CampusRelease } from '../../web/campus/world/release.ts';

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

/** Assets and locators must be served unchanged by the origin that published them. */
export async function identityResponse(origin: string, path: string) {
    const url = resourceAt(path, origin);
    if (new URL(url).origin !== origin) throw new Error('campus read left the configured data origin');
    const response = await fetch(url, {
        redirect: 'manual', cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(120_000),
        headers: { 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' },
    });
    if (response.status !== 200 || !response.body || response.redirected || response.url !== url
        || response.headers.has('Content-Range') || ![null, 'identity'].includes(response.headers.get('Content-Encoding'))) {
        await response.body?.cancel();
        throw new Error(`expected same-origin identity HTTP 200 for ${path} (got ${response.status})`);
    }
    return response;
}

export async function publishedV5Snapshot(origin: string): Promise<CampusRelease> {
    v5Entry(origin + CAMPUS_RELEASE_V5_PATH);
    const read = async (path: string): Promise<unknown> => (await identityResponse(origin, path)).json();
    const [snapshot, pointer] = await Promise.all([read(CAMPUS_RELEASE_V5_PATH), read(CAMPUS_POINTER_V5_PATH)]);
    if (!validV5Release(snapshot) || !isDeepStrictEqual(pointer, JSON.parse(JSON.stringify(campusPointer(snapshot))))) {
        throw new Error('the public campus release and pointer disagree');
    }
    v5Inventory(snapshot);
    return snapshot;
}

export function v5PublishMode(args: string[]): 'publish' | 'prepare' | 'verify' {
    if (!args.length) return 'publish';
    if (args.length === 1 && args[0] === '--prepare-only') return 'prepare';
    if (args.length === 1 && args[0] === '--verify-only') return 'verify';
    throw new Error('use no argument, --prepare-only, or --verify-only (not multiple modes)');
}
