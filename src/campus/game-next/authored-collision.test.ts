import { describe, expect, it } from 'vitest';
import { limitStep, parseCollisionAuthoring, waterBarriers, type CollisionAuthoring } from './authored-collision';

describe('declared water edge', () => {
  const box = [[0,0],[2,0],[2,2],[0,2]] as const;
  it('stops at the entry, even if the movement would exit again', () => {
    expect(limitStep([box], {x:-1,z:1}, 4, 0)).toBeCloseTo(.24975, 6);
    expect(limitStep([box], {x:-1,z:1}, 2, 0)).toBeCloseTo(.4995, 6);
  });
  it('allows parallel motion, dry motion and escape from an invalid start', () => {
    expect(limitStep([box], {x:-.001,z:.5}, 0, 1)).toBe(1);
    expect(limitStep([box], {x:-.1,z:3}, 2, 0)).toBe(1);
    expect(limitStep([box], {x:1,z:1}, -2, 0)).toBe(1);
  });
  it('uses the inside edge of an authored coping', () => {
    const border = [[0,0],[2,0],[2,-2],[0,-2],[0,0]] as const;
    const inner = [[.2,-.2],[1.8,-.2],[1.8,-1.8],[.2,-1.8],[.2,-.2]] as const;
    const authoring: CollisionAuthoring = {
      nonwalkable_water:{p:{plan:{type:'Polygon',coordinates:[[...border]]},water_m:-1}},
      volumes:[{entity_id:'p',role:'solid',plan:{type:'Polygon',coordinates:[[...border],[...inner]]},bottom_m:-1,top_m:.08}],
    };
    expect(limitStep(waterBarriers(authoring), {x:-1,z:1}, 1.1, 0)).toBe(1);
    expect(limitStep(waterBarriers(authoring), {x:-1,z:1}, 3, 0)*3).toBeCloseTo(1.199, 6);
  });
});

describe('authored collision declaration', () => {
  const plan = { type:'Polygon', coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]] };
  const valid = {
    volumes:[{role:'solid',entity_id:'dry coping',top_m:1,bottom_m:0,plan}],
    nonwalkable_water:{ basin:{water_m:-.5,plan} },
  };
  it('distinguishes omitted legacy metadata from a present declaration', () => {
    expect(parseCollisionAuthoring(undefined)).toBeNull();
    expect(parseCollisionAuthoring(valid)).toEqual(valid);
    expect(() => parseCollisionAuthoring(null)).toThrow();
    expect(() => parseCollisionAuthoring({})).toThrow();
  });
  it('rejects malformed intervals, roles and water records before attaching', () => {
    expect(() => parseCollisionAuthoring({...valid,volumes:[]})).toThrow();
    expect(() => parseCollisionAuthoring({...valid,volumes:[{...valid.volumes[0],top_m:0}]})).toThrow();
    expect(() => parseCollisionAuthoring({...valid,volumes:[{...valid.volumes[0],role:'visual'}]})).toThrow();
    expect(() => parseCollisionAuthoring({...valid,nonwalkable_water:[]})).toThrow();
    expect(() => parseCollisionAuthoring({...valid,nonwalkable_water:{basin:{water_m:'-.5',plan}}})).toThrow();
  });
  it('rejects open, degenerate and nonfinite polygon rings', () => {
    const check = (ring: number[][]) => parseCollisionAuthoring({
      ...valid, nonwalkable_water:{basin:{water_m:0,plan:{type:'Polygon',coordinates:[ring]}}},
    });
    expect(() => check([[0,0],[1,0],[1,1],[2,2]])).toThrow('Open collision ring');
    expect(() => check([[0,0],[1,0],[2,0],[0,0]])).toThrow('Degenerate collision ring');
    expect(() => check([[0,0],[Infinity,0],[1,1],[0,0]])).toThrow('Invalid collision vertex');
  });
});
