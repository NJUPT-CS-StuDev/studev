import { expect, it } from 'vitest';
import { isInWalkSight } from './visibility';
const north={yaw:0,verticalFov:54,aspect:16/9};
it('admits the 600 m corridor and edge-overlapping chunks, excludes behind and beyond',()=>{
  expect(isInWalkSight(0,0,[-8,-610,8,-600],north)).toBe(true);
  expect(isInWalkSight(0,0,[465,-540,565,-500],north)).toBe(true);
  expect(isInWalkSight(0,0,[-8,610,8,620],north)).toBe(false);
  expect(isInWalkSight(0,0,[-8,-730,8,-712],north)).toBe(false);
  expect(isInWalkSight(0,0,[-8,610,8,620],{...north,yaw:Math.PI})).toBe(true);
});
