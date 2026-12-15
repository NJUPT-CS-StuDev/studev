// NOAA geometric sun position (no horizon refraction); longitude is east-positive.
// Output points toward the sun in the renderer's East/Up/South metre frame.
export function solarEus(time: Date, latitude: number, longitude: number) {
  const rad = Math.PI / 180;
  const sin = (x: number) => Math.sin(x * rad);
  const cos = (x: number) => Math.cos(x * rad);
  const norm = (x: number) => (x % 360 + 360) % 360;
  if (!Number.isFinite(time.getTime()) || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) throw new RangeError('Invalid sun inputs');
  const t = (time.getTime() / 86400000 + 2440587.5 - 2451545) / 36525;
  const meanLong = norm(280.46646 + t * (36000.76983 + t * 0.0003032));
  const meanAnom = norm(357.52911 + t * (35999.05029 - 0.0001537 * t));
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center = sin(meanAnom) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    sin(2 * meanAnom) * (0.019993 - 0.000101 * t) + sin(3 * meanAnom) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = meanLong + center - 0.00569 - 0.00478 * sin(omega);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(omega);
  const decl = Math.asin(sin(eps) * sin(lambda)) / rad;
  const y = Math.tan(eps * rad / 2) ** 2;
  const e = eccentricity;
  const equationOfTime = 4 / rad * (y * sin(2 * meanLong) - 2 * e * sin(meanAnom) +
    4 * e * y * sin(meanAnom) * cos(2 * meanLong) - 0.5 * y ** 2 * sin(4 * meanLong) -
    1.25 * e ** 2 * sin(2 * meanAnom));
  const utcMins = (time.getUTCHours() * 3600 + time.getUTCMinutes() * 60 + time.getUTCSeconds()) / 60;
  const hour = norm((utcMins + equationOfTime + 4 * longitude) / 4) - 180;
  const east = -cos(decl) * sin(hour);
  const up = sin(latitude) * sin(decl) + cos(latitude) * cos(decl) * cos(hour);
  const south = sin(latitude) * cos(decl) * cos(hour) - cos(latitude) * sin(decl);
  return { eus: [east, up, south] as const, altitude: Math.asin(Math.max(-1, Math.min(1, up))) / rad,
    azimuth: norm(Math.atan2(east, -south) / rad) };
}
