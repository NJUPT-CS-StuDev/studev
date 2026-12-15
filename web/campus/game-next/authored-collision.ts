import { ShapeUtils, Vector2 } from 'three';
import type { World, default as Rapier } from '@dimforge/rapier3d-compat';

type Pair = readonly [number, number];
type Plan = { type: 'Polygon'; coordinates: Pair[][] };
type Volume = { entity_id: string; role: 'solid' | 'overhead'; plan: Plan; top_m: number; bottom_m: number };
export type CollisionAuthoring = {
  volumes: Volume[];
  nonwalkable_water: Record<string, { plan: Plan; water_m: number }>;
};

export const authoredGateModel = 'south-gate.glb';
const gateBasinId = '仙林/waters/003';

function cross([ax,ay]: Pair, [bx,by]: Pair, [cx,cy]: Pair) {
  return (bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
}

function between(a: Pair, b: Pair, p: Pair) {
  return p[0]>=Math.min(a[0],b[0]) && p[0]<=Math.max(a[0],b[0]) &&
    p[1]>=Math.min(a[1],b[1]) && p[1]<=Math.max(a[1],b[1]);
}

function intersects(a: Pair, b: Pair, c: Pair, d: Pair) {
  const abC=cross(a,b,c), abD=cross(a,b,d), cdA=cross(c,d,a), cdB=cross(c,d,b);
  return (abC===0 && between(a,b,c)) || (abD===0 && between(a,b,d)) ||
    (cdA===0 && between(c,d,a)) || (cdB===0 && between(c,d,b)) ||
    (abC*abD<0 && cdA*cdB<0);
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid authored collision object');
  return value as Record<string, unknown>;
}

function finite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid authored collision height');
  return value;
}

function planFrom(value: unknown): Plan {
  const input = object(value);
  if (input.type !== 'Polygon' || !Array.isArray(input.coordinates) || !input.coordinates.length)
    throw new Error('Missing authored collision polygon');
  const coordinates: Pair[][] = input.coordinates.map((ring: unknown) => {
    if (!Array.isArray(ring) || ring.length < 4) throw new Error('Invalid collision ring');
    const points: Pair[] = ring.map((p: unknown) => {
      if (!Array.isArray(p) || p.length !== 2 ||
        p.some(v => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('Invalid collision vertex');
      return [p[0], p[1]];
    });
    const [x,y] = points[0]!;
    const [endX,endY] = points[points.length-1]!;
    if (x !== endX || y !== endY) throw new Error('Open collision ring');
    let twiceArea = 0;
    for (let i=1;i<points.length;i++) {
      const [ax,ay]=points[i-1]!, [bx,by]=points[i]!;
      if (ax===bx && ay===by) throw new Error('Repeated collision vertex');
      twiceArea+=(ax-x)*(by-y)-(bx-x)*(ay-y);
    }
    if (!Number.isFinite(twiceArea) || Math.abs(twiceArea)<1e-9)
      throw new Error('Degenerate collision ring');
    const n=points.length-1;
    for (let i=0;i<n;i++) {
      const a=points[i]!, b=points[i+1]!, c=points[(i+2)%n]!;
      if (cross(a,b,c)===0 && (between(a,b,c) || between(b,c,a)))
        throw new Error('Overlapping adjacent collision edges');
      for (let j=i+2;j<n;j++) {
        if (i===0 && j===n-1) continue;
        if (intersects(a,b,points[j]!,points[j+1]!))
          throw new Error('Self-intersecting collision ring');
      }
    }
    return points;
  });
  const outer = coordinates[0]!;
  for (let h=1;h<coordinates.length;h++) {
    const hole=coordinates[h]!;
    for (let r=0;r<h;r++) {
      const other=coordinates[r]!;
      for (let i=1;i<hole.length;i++) for (let j=1;j<other.length;j++) {
        if (intersects(hole[i-1]!,hole[i]!,other[j-1]!,other[j]!))
          throw new Error('Intersecting collision rings');
      }
      if (r>0 && (inside(other,...hole[0]!) || inside(hole,...other[0]!)))
        throw new Error('Nested collision holes');
    }
    if (!inside(outer,...hole[0]!)) throw new Error('Collision hole outside outline');
  }
  return {type:'Polygon',coordinates};
}

/** An absent table is the old format; a present but malformed one fails closed. */
export function parseCollisionAuthoring(value: unknown): CollisionAuthoring | null {
  if (value === undefined) return null;
  const input=object(value);
  if (!Array.isArray(input.volumes) || !input.volumes.length) throw new Error('Missing authored collision volumes');
  const volumes=input.volumes.map((item: unknown): Volume => {
    const v=object(item);
    const {entity_id,role}=v;
    if (typeof entity_id!=='string' || !entity_id.trim() || (role!=='solid' && role!=='overhead'))
      throw new Error('Invalid authored collision volume');
    const bottom_m=finite(v.bottom_m), top_m=finite(v.top_m);
    if (top_m<=bottom_m) throw new Error('Invalid authored collision interval');
    return {entity_id,role,bottom_m,top_m,plan:planFrom(v.plan)};
  });
  const nonwalkable_water=Object.fromEntries(Object.entries(object(input.nonwalkable_water)).map(([id,item])=>{
    if (!id.trim()) throw new Error('Invalid authored water id');
    const w=object(item);
    return [id,{plan:planFrom(w.plan),water_m:finite(w.water_m)}] as const;
  }));
  return {volumes,nonwalkable_water};
}

/** The packaged South Gate model has a basin; neither may fall back to visual mesh collision. */
export function collisionForModels(value: unknown, models: readonly {file: string}[]) {
  const hasGate=models.some(ref=>ref.file===authoredGateModel);
  const authoring=parseCollisionAuthoring(value);
  if (hasGate && !authoring) throw new Error('Missing authored gate collision');
  if (!hasGate && authoring) throw new Error('Authored gate collision without a gate model');
  if (authoring && !Object.hasOwn(authoring.nonwalkable_water,gateBasinId))
    throw new Error('Missing authored gate basin');
  return authoring;
}

function rings(plan: Plan): Pair[][] {
  return plan.coordinates.map(ring => ring.slice(0,-1).map(([east,north])=>[east,-north]));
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
  const volumes=authoring.volumes.map(prism);
  const barriers=waterBarriers(authoring);
  for (const mesh of volumes) {
    world.createCollider(RAPIER.ColliderDesc.trimesh(mesh.positions,mesh.indices));
  }
  return barriers;
}
