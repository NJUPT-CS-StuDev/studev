import { solarEus } from './sun';

export type ReferenceSun =
  | { kind: 'capture-time'; capturedAt: string }
  | { kind: 'shadow-estimate'; azimuthDeg: number; altitudeDeg: number; evidence: string };
export type SolarGeometry = ReturnType<typeof solarEus>;

export function referenceSolar(input: ReferenceSun, latitude: number, longitude: number): SolarGeometry {
  if (input.kind === 'capture-time') {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(input.capturedAt)) {
      throw new RangeError('Photograph time must include an explicit offset');
    }
    return solarEus(new Date(input.capturedAt), latitude, longitude);
  }
  const {azimuthDeg: azimuth, altitudeDeg: altitude, evidence} = input;
  if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth >= 360 ||
      !Number.isFinite(altitude) || altitude <= 0 || altitude > 90 || !evidence.trim()) {
    throw new RangeError('Invalid reference shadow estimate');
  }
  const rad = Math.PI/180, h = altitude*rad, a = azimuth*rad;
  return {eus:[Math.cos(h)*Math.sin(a),Math.sin(h),-Math.cos(h)*Math.cos(a)],altitude,azimuth};
}
