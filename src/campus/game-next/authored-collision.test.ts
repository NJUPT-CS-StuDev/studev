import { describe, expect, it } from 'vitest';
import { limitStep, waterBarriers, type CollisionAuthoring } from './authored-collision';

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
