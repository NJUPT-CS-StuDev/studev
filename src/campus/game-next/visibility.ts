import { distanceToBounds, type Bounds } from './chunk-stream';

export const campusSightM=700;
export type WalkSight = {yaw:number; verticalFov:number; aspect:number};

/** Conservative horizontal frustum test; upright or pitched views keep possibly visible tiles. */
export function isInWalkSight(x:number,z:number,box:Bounds,sight:WalkSight) {
  if(distanceToBounds(x,z,box)>campusSightM) return false;
  const [w,n,e,s]=box;
  const ex=(w+e)*.5-x, nz=(n+s)*.5-z;
  const d=Math.hypot(ex,nz), size=.5*Math.hypot(e-w,s-n);
  if(d<=size) return true;
  const centerCos=(ex*Math.sin(sight.yaw)-nz*Math.cos(sight.yaw))/d;
  const halfHorizontal=Math.atan(Math.tan(sight.verticalFov*Math.PI/360)*sight.aspect);
  return centerCos>=Math.cos(Math.min(Math.PI,halfHorizontal+Math.asin(size/d)+.12));
}
