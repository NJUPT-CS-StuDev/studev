import { destinationIds, parseRelease } from './protocol';

async function json(path: string, cache: RequestCache) {
    const response = await fetch(path, { cache, credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('World destinations unavailable');
    return response.json() as Promise<unknown>;
}

/** Read just the current pointer and its immutable landing index, never the engine or world pack. */
export async function loadGameDestinations(): Promise<ReadonlySet<string>> {
    const release = parseRelease(await json('/world/release.json', 'no-cache'));
    const index = await json(`/world/assets/${release.places}/places.json`, 'default');
    return destinationIds(index, release.world);
}

export function gameDestinationHref(id: string, destinations: ReadonlySet<string>): string | undefined {
    if (destinations.has(id)) return `/world/?${new URLSearchParams({ at: id })}`;
}
