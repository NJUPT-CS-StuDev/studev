import { describe, expect, it } from 'vitest';
import { campusFrame, validTerrainBounds } from './campus-frame';

describe('authored campus overview', () => {
  const bounds=[-1040,-950,1640,1900] as const;
  it.each([.55,1,1.78,2.22])('fits all four edges at aspect %f', aspect => {
    expect(validTerrainBounds(bounds)).toBe(true);
    const {x,z,halfX,halfZ}=campusFrame(bounds,aspect);
    expect(x-halfX).toBeLessThan(bounds[0]);
    expect(x+halfX).toBeGreaterThan(bounds[2]);
    expect(z-halfZ).toBeLessThan(bounds[1]);
    expect(z+halfZ).toBeGreaterThan(bounds[3]);
    expect(halfX/halfZ).toBeCloseTo(aspect,12);
  });
  it('rejects malformed and overflowed ground bounds', () => {
    for(const bad of [null,{},[0,0,2,8],[5,10,0,0],[0,0,8,Infinity],[-1e308,0,1e308,8]]) {
      expect(validTerrainBounds(bad)).toBe(false);
    }
  });
});
