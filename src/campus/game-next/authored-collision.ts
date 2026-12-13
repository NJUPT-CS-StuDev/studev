import { ShapeUtils, Vector2 } from 'three';
import type { World, default as Rapier } from '@dimforge/rapier3d-compat';

type Pair = readonly [number, number];
type Plan = { type: 'Polygon'; coordinates: Pair[][] };
type Volume = { entity_id: string; role: 'solid' | 'overhead'; plan: Plan; top_m: number; bottom_m: number };
export type CollisionAuthoring = {
  volumes: Volume[];
  nonwalkable_water: Record<string, { plan: Plan; water_m: number }>;
};

export const gatePhysicsSource = '40b97ec6d68538f3152b9eef818d354e82c1c848';
export const authoredGateModel = 'south-gate.glb';

function rings(plan: Plan): Pair[][] {
  if (plan?.type !== 'Polygon' || !Array.isArray(plan.coordinates) || !plan.coordinates.length)
    throw new Error('Missing authored collision polygon');
  return plan.coordinates.map(ring => {
    if (!Array.isArray(ring) || ring.length < 4 || !ring.every(p =>
      Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])))
      throw new Error('Invalid collision ring');
    const first = ring[0]!, last = ring[ring.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) throw new Error('Open collision ring');
    return ring.slice(0, -1).map(([east, north]) => [east, -north]);
  });
}

export function prism(volume: Volume) {
  const { plan, bottom_m: bottom, top_m: top, role } = volume;
  if (!(Number.isFinite(bottom) && Number.isFinite(top) && top > bottom) ||
      (role !== 'solid' && role !== 'overhead')) throw new Error('Invalid collision volume');
  const plans = rings(plan), closed = plans.map(r => r.map(([x,z]) => new Vector2(x,z)));
  const caps = ShapeUtils.triangulateShape(closed[0]!, closed.slice(1));
  if (!caps.length) throw new Error('Empty collision prism');
  const points = plans.flat(), n = points.length;
  const positions = new Float32Array([...points.flatMap(([x,z]) => [x,top,z]), ...points.flatMap(([x,z]) => [x,bottom,z])]);
  const indices: number[] = [];
  for (const [a,b,c] of caps) indices.push(c!,b!,a!,a!+n,b!+n,c!+n);
  let first = 0;
  for (const ring of plans) {
    for (let i=0; i<ring.length; i++) {
      const a=first+i, b=first+(i+1)%ring.length;
      indices.push(a,b,b+n,a,b+n,a+n);
    }
    first += ring.length;
  }
  return { positions, indices:new Uint32Array(indices) };
}

function inside(ring: readonly Pair[], x: number, z: number) {
  let result = false;
  let prev = ring.at(-1)!;
  for (const p of ring) {
    if ((p[1]>z)!==(prev[1]>z) && x < (prev[0]-p[0])*(z-p[1])/(prev[1]-p[1])+p[0]) result = !result;
    prev = p;
  }
  return result;
}

export function waterBarriers(authoring: CollisionAuthoring) {
  return Object.entries(authoring.nonwalkable_water).flatMap(([id, water]) => {
    if (!Number.isFinite(water.water_m)) throw new Error('Invalid water level');
    const outline = rings(water.plan);
    const rims = authoring.volumes.filter(v => v.entity_id === id && v.role === 'solid')
      .flatMap(v => rings(v.plan).slice(1));
    // Use the inner rim edge when the authored basin includes a real coping.
    // It remains physical and can be stepped onto; nothing spans across it.
    return rims.length ? rims : [outline[0]!];
  });
}

export function limitStep(barriers: readonly (readonly Pair[])[], from: { x:number; z:number }, dx: number, dz: number) {
  let fraction = 1;
  const length = Math.hypot(dx,dz);
  if (length < 1e-10) return fraction;
  for (const ring of barriers) {
    const cuts = [0,1];
    let a = ring.at(-1)!;
    for (const b of ring) {
      const ex=b[0]-a[0], ez=b[1]-a[1];
      const divisor=dx*ez-dz*ex;
      if (Math.abs(divisor)>1e-12) {
        const ox=a[0]-from.x, oz=a[1]-from.z;
        const t=(ox*ez-oz*ex)/divisor, u=(ox*dz-oz*dx)/divisor;
        if (t>0 && t<1 && u>=0 && u<=1) cuts.push(t);
      }
      a=b;
    }
    cuts.sort((a,b)=>a-b);
    if (inside(ring,from.x,from.z)) continue; // allow recovery from inside an invalid start
    for (let i=1; i<cuts.length; i++) {
      const start=cuts[i-1]!, middle=(start+cuts[i]!)/2;
      if (inside(ring,from.x+dx*middle,from.z+dz*middle)) {
        fraction=Math.min(fraction,Math.max(0,start-.001/length));
        break;
      }
    }
  }
  return fraction;
}

export function installGateCollision(world: World, RAPIER: typeof Rapier, authoring: CollisionAuthoring) {
  if (!Array.isArray(authoring?.volumes) || !authoring.volumes.length || !authoring.nonwalkable_water)
    throw new Error('Incomplete preview collision data');
  for (const v of authoring.volumes) {
    const mesh = prism(v);
    world.createCollider(RAPIER.ColliderDesc.trimesh(mesh.positions,mesh.indices));
  }
  return waterBarriers(authoring);
}
