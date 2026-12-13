/** Radial dead zone and circular clamp, independent of screen orientation. */
export function stickVector(dx: number, dy: number, radius: number): [number, number] {
  if (radius <= 0) return [0, 0];
  const distance = Math.hypot(dx, dy);
  const dead = radius * .12;
  if (distance <= dead) return [0, 0];
  const scale = Math.min((distance - dead) / (radius - dead), 1) / distance;
  return [dx * scale, dy * scale];
}
