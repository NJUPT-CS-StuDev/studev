import { destinationIds, parseRelease, type WorldRelease } from './protocol';

export const asset = (hash: string, file: string) => `/world/assets/${hash}/${file}`;

async function json(path: string, cache: RequestCache) {
    const response = await fetch(path, { cache, credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('Missing world asset');
    return response.json() as Promise<unknown>;
}

export const worldRelease = async () => parseRelease(await json('/world/release.json', 'no-cache'));
export const arrivals = (release: WorldRelease) => json(asset(release.places, 'places.json'), 'default');

/** Only metadata. Opening search never launches the engine or downloads a world. */
export async function loadGameDestinations() {
    const release = await worldRelease();
    return destinationIds(await arrivals(release), release.world);
}
