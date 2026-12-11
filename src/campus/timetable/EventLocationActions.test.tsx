import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LocationActions } from './EventLocationActions';

// Deliberately synthetic: proves the wiring for an approved exact ID, not that a published class has one.
const id = '仙林/测试教室 ＆ 1';
const destinations = new Set([id]);
const base = { date: '2026-12-11', start: 480, room: id };
const links = (event: Parameters<typeof LocationActions>[0]['event'], known?: ReadonlySet<string>) =>
    [...renderToStaticMarkup(<LocationActions event={event} destinations={known} />)
        .matchAll(/href="([^"]+)"/g)].map(m => new URL(m[1]!.replaceAll('&amp;', '&'), 'https://test.invalid'));

describe('academic event location actions', () => {
    it.each(['meeting', 'lab', 'exam'] as const)('preserves both map actions and the exact approved %s target', source => {
        const [map, directions, game] = links({ ...base, [source]: { room: id } }, destinations);
        expect(map?.pathname).toBe('/map/');
        expect(map?.searchParams.get('place')).toBe(id);
        expect(map?.searchParams.get('t')).toBeTruthy();
        expect(directions?.pathname).toBe('/map/');
        expect(directions?.searchParams.get('nav')).toBe(id);
        expect(game?.pathname).toBe('/world/');
        expect([...game!.searchParams]).toEqual([['at', id]]);
    });
    it.each([
        ['unloaded index', { ...base, meeting: { room: id } }, undefined],
        ['missing room identity', { ...base, meeting: { room: null } }, destinations],
        ['room in an approved building', { ...base, room: id + '-301', exam: { room: id + '-301' } }, destinations],
        ['same local label on another campus', { ...base, room: id.replace('仙林', '三牌楼'), lab: { room: id.replace('仙林', '三牌楼') } }, destinations],
        ['display target and source identity disagree', { ...base, room: id + '-302', meeting: { room: id } }, destinations],
    ] as const)('keeps only the two map actions: %s', (_, event, known) => {
        expect(links(event, known).map(url => url.pathname)).toEqual(['/map/', '/map/']);
    });
    it('leaves a locationless event without actions', () => {
        expect(links({ ...base, room: null, exam: { room: null } }, destinations)).toEqual([]);
    });
});
