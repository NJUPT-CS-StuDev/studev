import { describe, expect, it } from 'vitest';
import { gamePlaceHref } from './game-link';

describe('game result links', () => {
    it('preserves the complete scoped place identity in a single parameter', () => {
        const href = gamePlaceHref({ source: 'places', id: 'places/仙林/图书馆 ＆ 教学&#1' });
        const url = new URL(href!, 'https://studev.cn');
        expect(url.pathname).toBe('/world/');
        expect([...url.searchParams]).toEqual([['at', '仙林/图书馆 ＆ 教学&#1']]);
        expect(url.hash).toBe('');
    });

    it.each([
        { source: 'rooms', id: 'rooms/仙林/教2-301' },
        { source: 'places', id: 'places/三牌楼/图书馆' },
        { source: 'places', id: 'places/仙林/' },
        { source: 'places', id: '仙林/教2' },
        { source: 'notices', id: 'places/仙林/教2' },
    ])('does not offer a game action for $id from $source', result => {
        expect(gamePlaceHref(result)).toBeUndefined();
    });
});
