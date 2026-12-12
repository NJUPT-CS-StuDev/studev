import { expect, test } from 'vitest';
import { solarEus } from './sun';
import { referenceSolar } from './solar-reference';
const site = [32.1136,118.9283] as const;
test('capture time is an absolute instant, independent of browser timezone', () => {
  const photo = {kind:'capture-time',capturedAt:'2026-07-03T07:15:00+08:00'} as const;
  expect(referenceSolar(photo,...site)).toEqual(solarEus(new Date('2026-07-02T23:15:00Z'),...site));
  expect(()=>referenceSolar({...photo,capturedAt:'2026-07-03T07:15:00'},...site)).toThrow();
});
test('a photo shadow direction is EUS, unit length, and need not name a timestamp', () => {
  const sun = referenceSolar({kind:'shadow-estimate',azimuthDeg:75,altitudeDeg:21,evidence:'fixed observation'},...site);
  expect(Math.hypot(...sun.eus)).toBeCloseTo(1,12);
  expect(sun.eus[0]).toBeGreaterThan(0);
  expect(sun.eus[2]).toBeLessThan(0);
  expect(()=>referenceSolar({kind:'shadow-estimate',azimuthDeg:75,altitudeDeg:-1,evidence:'unknown'},...site)).toThrow();
});
