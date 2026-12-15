import { describe, expect, it } from 'vitest';
import { stepDirection, viewPose } from './cameras';

describe('shared world camera modes', () => {
  it('anchors overhead to the walker without changing position or facing', () => {
    const eye = [37, 5, -9] as const;
    const walk = viewPose(eye, 0.7, 0.2, 'walk');
    const above = viewPose(eye, 0.7, 0.2, 'overview');
    expect(above.target).toEqual(eye);
    expect(above.position).toEqual([37, 65, -9]);
    expect(above.up).toEqual([0, 0, -1]);
    expect(viewPose(eye, 0.7, 0.2, 'walk')).toEqual(walk);
  });
  it('normalizes diagonal speed, with forward matching the eye direction', () => {
    expect(Math.hypot(...stepDirection(.8, 1, 1))).toBeCloseTo(1, 12);
    const ray = viewPose([0, 0, 0], .8, 0, 'walk').target;
    expect(stepDirection(.8, 0, 1)).toEqual([ray[0], ray[2]]);
  });
});
