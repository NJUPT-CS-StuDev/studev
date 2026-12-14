import { describe, expect, it } from 'vitest';
import { destinationIds, resolvePlace } from '../game/protocol';
import { gamePlaceHref } from './game-link';

const world = 'f'.repeat(64);
const punctuated = '仙林/站点 ＆ 教学&#1';
const index = { format: 'studev-world-arrivals/1', source: { worldSha256: world },
    places: { [punctuated]: [1, 2, 3], '周边/南邮西公交站': [3, 4, 5], '仙林/图书馆南侧停车场': [91, -13, -252] },
    unavailable: { '仙林/室内': 'reference-only', '仙林/危险支撑': 'unsafe-support', '三牌楼/门': 'outside-grid' } };
const destinations = destinationIds(index, world);

describe('game result links', () => {
    it.each(Object.entries(index.places))('links the exact supported destination %s', (id, voxel) => {
        const href = gamePlaceHref({ source: 'places', id: 'places/' + id }, destinations);
        const url = new URL(href!, 'https://studev.cn');
        expect(url.pathname).toBe('/world/');
        expect([...url.searchParams]).toEqual([['at', id]]);
        expect(url.hash).toBe('');
        expect(resolvePlace(index, url.searchParams.get('at')!, world)).toEqual({ position: voxel });
    });

    it.each([
        ...Object.keys(index.unavailable).map(id => ({ source: 'places', id: 'places/' + id })),
        { source: 'places', id: 'places/仙林/图书馆' }, // Its parking lot is not the library.
        { source: 'places', id: 'places/图书馆南侧停车场' },
        { source: 'places', id: 'places/__proto__' },
        { source: 'places', id: punctuated },
        { source: 'rooms', id: 'places/' + punctuated },
        { source: 'notices', id: 'places/' + punctuated },
    ])('does not offer a game action for $id from $source', result => {
        expect(gamePlaceHref(result, destinations)).toBeUndefined();
    });
    it('shows no game action before the index can be verified', () => {
        expect(gamePlaceHref({ source: 'places', id: 'places/' + punctuated }, new Set())).toBeUndefined();
    });
});
