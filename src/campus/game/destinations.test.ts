import { afterEach, expect, it, vi } from 'vitest';
import { loadGameDestinations } from './destinations';

const release = { schema: 1, engine: 'a'.repeat(40), places: 'b'.repeat(64), bridge: 'c'.repeat(64), world: 'd'.repeat(64) };
const index = { format: 'studev-world-arrivals/1', source: { worldSha256: release.world },
    places: { '仙林/东门': [404,-15,303] }, unavailable: { '仙林/室内': 'reference-only' } };
function serve(value: unknown, status = 200) {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(Response.json(value, { status }));
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
}
afterEach(() => vi.unstubAllGlobals());
it('only fetches the same-origin pointer and its exact addressed destination index', async () => {
    const fetcher = serve(index);
    expect([...(await loadGameDestinations())]).toEqual(['仙林/东门']);
    expect(fetcher.mock.calls).toEqual([
        ['/world/release.json', { cache: 'no-cache', credentials: 'same-origin', redirect: 'error' }],
        [`/world/assets/${release.places}/places.json`, { cache: 'default', credentials: 'same-origin', redirect: 'error' }],
    ]);
});
it.each([
    { ...index, source: { worldSha256: release.bridge } },
    { ...index, places: { bad: [0.1,0,0] } },
    { ...index, places: { '仙林/室内': [0,0,0] } },
])('does not produce links from an inconsistent index', async value => {
    serve(value);
    await expect(loadGameDestinations()).rejects.toThrow();
});
it('does not return destinations when the index is missing', async () => {
    serve(null, 404);
    await expect(loadGameDestinations()).rejects.toThrow();
});
