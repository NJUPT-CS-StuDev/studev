import { isDeepStrictEqual } from 'node:util';
import { CAMPUS_POINTER_V5_PATH, CAMPUS_RELEASE_V5_PATH, campusPointer, validV5Release } from '../../src/campus/world/release.ts';
import { v5Inventory } from './channel-v5.ts';
import { IdentityReadError, readIdentityBody } from './frozen-45.ts';

export const FIRST_V5_MAP = 'map-v1.0.0';

// Probe both locators independently. Only two same-origin 404s open the
// bootstrap path; a partial/malformed v5 publication must never be erased.
export async function publishedV5Snapshot(origin: string) {
    const at = async (path: string) => {
        try { return { body: await readIdentityBody(origin, path) }; }
        catch (error) {
            if (error instanceof IdentityReadError && error.status === 404 && error.plainStatus) return { missing: true } as const;
            throw error;
        }
    };
    const [release, pointer] = await Promise.all([at(CAMPUS_RELEASE_V5_PATH), at(CAMPUS_POINTER_V5_PATH)]);
    if (release.missing && pointer.missing) return undefined;
    if (!release.body || !pointer.body) throw new Error('only one published v5 locator is present; refusing 4.5 replacement');
    const snapshot: unknown = JSON.parse(release.body.toString('utf8'));
    const location: unknown = JSON.parse(pointer.body.toString('utf8'));
    if (!validV5Release(snapshot) || !isDeepStrictEqual(location, JSON.parse(JSON.stringify(campusPointer(snapshot))))) {
        throw new Error('existing v5 locators disagree; refusing 4.5 replacement');
    }
    v5Inventory(snapshot);
    return snapshot;
}

export function legacyRefreshRequired(snapshot: Awaited<ReturnType<typeof publishedV5Snapshot>>, map: string) {
    if (snapshot) return false;
    if (map !== FIRST_V5_MAP) throw new Error('first publication waits for the published ' + FIRST_V5_MAP + ' map release');
    return true;
}
