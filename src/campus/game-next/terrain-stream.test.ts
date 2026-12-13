import { expect, it } from 'vitest';
import { constrainGroundStep } from './terrain-stream';
const west=[-4,-8,0,8] as const, east=[0,-8,5,8] as const;

it('stops by one capsule radius at an unloaded seam and proceeds when the tile attaches',()=>{
  expect(constrainGroundStep([west],-.4,0,.13,0,.30)*.13).toBeCloseTo(.1,3);
  expect(constrainGroundStep([west],-.30,0,.13,0,.30)).toBe(0);
  expect(constrainGroundStep([west,east],-.30,0,.13,0,.30)).toBe(1);
  expect(constrainGroundStep([west,east],-.10,0,.13,0,.30)).toBe(1);
});
it('permits travel parallel to or away from an unloaded neighbour',()=>{
  expect(constrainGroundStep([west],-.30,0,0,.1,.30)).toBe(1);
  expect(constrainGroundStep([west],-.30,0,-.1,0,.30)).toBe(1);
  expect(constrainGroundStep([west],-.30,0,0,0,.30)).toBe(1);
});
