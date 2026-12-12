export type Point = readonly [number, number, number];
export type ViewMode = 'walk' | 'overview';

export function viewPose(eye: Point, yaw: number, pitch: number, mode: ViewMode) {
  const [x, y, z] = eye;
  const horizontal = Math.cos(pitch);
  if (mode === 'overview') {
    return { position: [x, y + 60, z], target: [x, y, z], up: [0, 0, -1] } as const;
  }
  return {
    position: eye,
    target: [x + Math.sin(yaw) * horizontal, y + Math.sin(pitch), z - Math.cos(yaw) * horizontal],
    up: [0, 1, 0],
  } as const;
}

export function stepDirection(yaw: number, right: number, forward: number) {
  const length = Math.max(1, Math.hypot(right, forward));
  return [(Math.cos(yaw) * right + Math.sin(yaw) * forward) / length,
    (Math.sin(yaw) * right - Math.cos(yaw) * forward) / length] as const;
}

/** Fit the north-up overview entirely inside the authored ground footprint. */
export function overviewFrame(eye: Point, aspect: number, bounds: readonly [number, number, number, number]) {
  const [w, n, e, s] = bounds;
  const halfZ = Math.min(42, (s - n) / 2 - 1, ((e - w) / 2 - 1) / aspect);
  const halfX = halfZ * aspect;
  const x = Math.max(w + halfX + 1, Math.min(e - halfX - 1, eye[0]));
  const z = Math.max(n + halfZ + 1, Math.min(s - halfZ - 1, eye[2]));
  return { center: [x, eye[1], z] as const, halfX, halfZ };
}
