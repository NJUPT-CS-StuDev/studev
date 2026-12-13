import { describe, expect, it } from 'vitest';
import { stickVector } from './stick';

describe('fixed touch stick', () => {
  it('does not move in the radial dead zone or at zero layout size', () => {
    expect(stickVector(2, 2, 30)).toEqual([0, 0]);
    expect(stickVector(8, -9, 0)).toEqual([0, 0]);
  });
  it('keeps an analog response between center and maximum', () => {
    expect(stickVector(0, -25, 50)[1]).toBeCloseTo(-.431818);
  });
  it('clamps a diagonal to the same speed as a cardinal direction', () => {
    const [x, y] = stickVector(70, -70, 50);
    expect(Math.hypot(x, y)).toBeCloseTo(1);
    expect(x).toBeCloseTo(-y);
  });
});
