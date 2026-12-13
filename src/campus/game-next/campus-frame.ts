import type { Bounds } from './chunk-stream';

/** Fit the complete authored footprint, with a small neutral surround when the aspect differs. */
export function campusFrame(bounds: Bounds, aspect: number) {
  const [w,n,e,s] = bounds;
  const width=e-w, depth=s-n;
  const halfZ=Math.max(depth/2,width/2/aspect)*1.025;
  return { x:w+width/2, z:n+depth/2, halfX:halfZ*aspect, halfZ };
}

export function validTerrainBounds(value: unknown): value is Bounds {
  if (!Array.isArray(value) || value.length!==4 || !value.every(Number.isFinite)) return false;
  const [w,n,e,s]=value;
  return Number.isFinite(e-w) && Number.isFinite(s-n) && e-w>4 && s-n>4;
}
