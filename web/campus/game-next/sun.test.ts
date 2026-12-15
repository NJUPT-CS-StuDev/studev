import { describe, expect, it } from 'vitest';
import { solarEus } from './sun';
describe('geometric solar position', () => {
  it('puts the September afternoon sun west and above the Xianlin campus', () => {
    const a = solarEus(new Date('2026-09-15T15:15:00+08:00'), 32.1136, 118.9283);
    expect(a.altitude).toBeGreaterThan(25);
    expect(a.altitude).toBeLessThan(45);
    expect(a.azimuth).toBeGreaterThan(240);
    expect(a.azimuth).toBeLessThan(275);
    expect(a.eus[0]).toBeLessThan(0);
    expect(Math.hypot(...a.eus)).toBeCloseTo(1, 12);
  });
  it('is time-zone invariant and changes the east sign across solar noon', () => {
    const a = solarEus(new Date('2026-09-15T07:15:00Z'), 32.1136, 118.9283);
    expect(a).toEqual(solarEus(new Date('2026-09-15T15:15:00+08:00'), 32.1136, 118.9283));
    expect(solarEus(new Date('2026-09-15T08:30:00+08:00'), 32.1136, 118.9283).eus[0]).toBeGreaterThan(0);
    expect(solarEus(new Date('2026-09-15T00:00:00+08:00'), 32.1136, 118.9283).altitude).toBeLessThan(0);
  });
});
