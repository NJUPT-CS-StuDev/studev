import type { Bounds } from './chunk-stream';

export function containsGround(bounds: Bounds, x: number, z: number) {
  return bounds[0]<=x && x<=bounds[2] && bounds[1]<=z && z<=bounds[3];
}

/** Until neighbouring support has been installed, stop the capsule short of its edge. */
export function constrainGroundStep(ready: readonly Bounds[], x: number, z: number,
  dx: number, dz: number, clearance: number) {
  const length=Math.hypot(dx,dz);
  if (!length) return 1;
  const safe=(t:number)=>{
    const cx=x+dx*t, cz=z+dz*t;
    return ready.some(box=>containsGround(box,cx,cz)) &&
      ready.some(box=>containsGround(box,cx+dx*clearance/length,cz+dz*clearance/length));
  };
  if (safe(1)) return 1;
  if (!safe(0)) return 0;
  let lo=0,hi=1;
  for(let i=0;i<9;i++) {
    const mid=(lo+hi)/2;
    if(safe(mid)) lo=mid; else hi=mid;
  }
  return lo;
}
