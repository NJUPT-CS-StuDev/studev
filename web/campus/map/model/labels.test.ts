import { describe, expect, it } from 'vitest';
import { labelRule, labelVisibility } from './labels';
import type { Place } from '../../world/space';

const entity = (id: string, kind: string, extra: Partial<Place> = {}): Place => ({ id, kind, names: [id], sources: ['map'], routing: { type: 'target', id }, ...extra });
const byId = new Map([entity('仙林', 'campus'), entity('仙林/三食堂', 'building', { parent: '仙林', category: '食堂', tier: 1 })].map(place => [place.id, place]));

describe('map labels', () => {
    it('names buildings by tier, a taught one first', () => {
        expect(labelRule(byId.get('仙林/三食堂')!, byId)).toEqual({ minZoom: 15.1, priority: 1 });
        expect(labelRule(entity('仙林/热水房', 'building', { parent: '仙林', category: '设施', tier: 3 }), byId)).toEqual({ minZoom: 16.8, priority: 3 });
        expect(labelRule(entity('仙林/教3', 'building', { parent: '仙林', category: '教学楼', tier: 1 }), byId, true)).toEqual({ minZoom: 14.5, priority: 0 });
    });
    it('names a place inside a building close up, one off campus later, and parking never', () => {
        expect(labelRule(entity('仙林/东门', 'place', { parent: '仙林', category: '校门', tier: 1 }), byId)).toEqual({ minZoom: 15.6, priority: 2 });
        expect(labelRule(entity('仙林/三食堂库迪咖啡', 'place', { parent: '仙林/三食堂', category: '咖啡茶饮', tier: 3 }), byId)).toEqual({ minZoom: 17.4, priority: 4 });
        expect(labelRule(entity('周边/麦当劳', 'place', { category: '快餐小吃', tier: 3 }), byId)).toEqual({ minZoom: 17.4, priority: 5 });
        expect(labelRule(entity('仙林/教1西侧停车场', 'place', { parent: '仙林', category: '停车场', tier: 3 }), byId)).toBeNull();
        expect(labelRule(entity('仙林/教3-601', 'room', { parent: '仙林/教3/6' }), byId)).toBeNull();
    });
});

describe('label visibility', () => {
    const layout = (x: number) => [{ el: x, at: [x, 32, 10] as const }];
    it('keeps one readback in flight and only checks the latest view when the camera moves', async () => {
        const first = Promise.withResolvers<boolean[]>();
        const requests: number[] = [], results: number[][] = [], errors: unknown[] = [];
        const depth = labelVisibility<number>(points => {
            requests.push(points[0]![0]);
            return requests.length === 1 ? first.promise : Promise.resolve([false]);
        }, hidden => results.push([...hidden]), error => errors.push(error));
        depth.check(layout(118));
        for (let i = 1; i <= 200; i++) depth.check(layout(118 + i / 1000));
        expect(requests).toEqual([118]);
        first.reject(new Error('stale readback'));
        await first.promise.catch(() => {});
        expect(requests).toEqual([118, 118.2]);
        expect(results).toEqual([[118.2]]);
        expect(errors).toEqual([]);
    });
    it('allows retry after an error and ignores disposal with a newer layout waiting', async () => {
        const pending = Promise.withResolvers<boolean[]>();
        const results: number[][] = [], errors: unknown[] = [];
        let calls = 0;
        const depth = labelVisibility<number>(() => {
            calls++;
            if (calls === 1) return Promise.reject('unavailable');
            return calls === 2 ? Promise.resolve([true]) : pending.promise;
        }, hidden => results.push([...hidden]), error => errors.push(error));
        depth.check(layout(118));
        await Promise.resolve();
        expect(errors).toEqual(['unavailable']);
        depth.check(layout(118));
        await Promise.resolve();
        expect(results).toEqual([[]]);
        depth.check(layout(119));
        depth.check(layout(120));
        depth.dispose();
        pending.reject(new Error('Renderer is disposed'));
        await Promise.resolve();
        expect(calls).toBe(3);
        expect(errors).toEqual(['unavailable']);
        expect(results).toEqual([[]]);
    });
});
