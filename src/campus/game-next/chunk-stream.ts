export type Bounds = readonly [west: number, north: number, east: number, south: number];
export class PreviewIntegrityError extends Error {}

export type Block = { file: string; sha256: string; bounds: Bounds; kind?: 'terrain' | 'skeleton' | 'overview' | 'authored' | 'trees' };

export function distanceToBounds(x: number, z: number, bounds: Bounds) {
  return Math.hypot(Math.max(bounds[0] - x, 0, x - bounds[2]), Math.max(bounds[1] - z, 0, z - bounds[3]));
}

// Bound concurrent downloads and attach one prepared chunk per rendered frame.
// A completed chunk is retained for this small pilot; camera swaps share the cache.
export function chunkStream<T>(blocks: readonly Block[], load: (ref: Block, signal: AbortSignal) => Promise<T>, attach: (item: T) => void) {
  const authored=blocks.filter(ref=>ref.kind==='authored');
  const tile=64;
  const cells=new Map<string,Block[]>();
  const broad: Block[]=[];
  const cell=(m:number)=>Math.floor(m/tile);
  for (const ref of blocks) {
    if (ref.kind==='overview') continue;
    const [w,n,e,s]=ref.bounds.map(cell) as [number,number,number,number];
    // An unusually large model is cheap to test directly; don't fill the grid with it.
    if (![w,n,e,s].every(Number.isSafeInteger) || (e-w+1)*(s-n+1)>64) {
      broad.push(ref);
      continue;
    }
    for(let ix=w;ix<=e;ix++) for(let iz=n;iz<=s;iz++) {
      const key=ix+','+iz;
      const bucket=cells.get(key);
      if (bucket) bucket.push(ref); else cells.set(key,[ref]);
    }
  }
  function nearby(x:number,z:number,radius:number) {
    const w=cell(x-radius), n=cell(z-radius), e=cell(x+radius), s=cell(z+radius);
    if (![w,n,e,s].every(Number.isSafeInteger) || (e-w+1)*(s-n+1)>64) return blocks;
    const refs=new Set(broad);
    for(let ix=w;ix<=e;ix++) for(let iz=n;iz<=s;iz++) {
      for(const ref of cells.get(ix+','+iz)??[]) refs.add(ref);
    }
    return refs;
  }
  const pending = new Map<string, { abort: AbortController; survey: boolean }>();
  const resident = new Set<string>();
  const failures = new Map<string, { attempts: number; next: number; integrity: boolean }>();
  const ready = new Map<string, T>();
  let last:[number,number,number,boolean,((bounds:Bounds)=>boolean)?]|undefined;
  let candidates: {block:Block; distance:number; rank:number}[]=[];
  return {
    tick(x: number, z: number, radius: number, now: number, survey = false, inSight?: (bounds:Bounds)=>boolean) {
      if (!last || last[0]!==x || last[1]!==z || last[2]!==radius || last[3]!==survey || last[4]!==inSight) {
        const leavingSurvey=last?.[3]===true && !survey;
        last=[x,z,radius,survey,inSight];
        candidates=[];
        for (const block of survey ? blocks :
          inSight ? blocks : new Set([...nearby(x,z,radius),...authored])) {
          if (block.kind==='overview') continue;
          const distance=distanceToBounds(x,z,block.bounds);
          if (block.kind==='trees' && !survey && !inSight?.(block.bounds)) continue;
          const rank=block.kind==='trees' ? 4 : (block.kind==='terrain' && distance<=radius) ? 0 :
            block.kind==='authored' ? 1 : distance<=radius ? 2 : 3;
          if (block.kind==='authored' || distance<=radius ||
              (survey && (block.kind==='terrain' || block.kind==='skeleton' || block.kind==='trees')) ||
              (!survey && inSight?.(block.bounds)))
            candidates.push({block,distance,rank});
        }
        candidates.sort((a,b)=>a.rank-b.rank || a.distance-b.distance || a.block.file.localeCompare(b.block.file));
        if (leavingSurvey) {
          // A shared queue must not make walking wait on distant survey I/O.
          // Keep near work and resident geometry, even if survey requested it.
          const nearbyWalk=new Set(candidates.filter(c=>c.distance<=radius).map(c=>c.block.file));
          for(const [file,request] of pending) {
            if (request.survey && !nearbyWalk.has(file)) {
              pending.delete(file);
              request.abort.abort();
            }
          }
          for(const file of ready.keys()) if(!nearbyWalk.has(file)) ready.delete(file);
        }
      }
      const firstReady = candidates.find(({ block }) => ready.has(block.file));
      const key = firstReady?.block.file ?? ready.keys().next().value;
      if (key !== undefined) {
        // A ready entry can contain a falsy payload in generic implementations.
        attach(ready.get(key)!);
        ready.delete(key);
        resident.add(key);
      }
      for (const { block } of candidates) {
        if (pending.size + ready.size >= 2) break;
        const key = block.file;
        const failure = failures.get(key);
        if (resident.has(key) || pending.has(key) || ready.has(key) ||
          (failure && (failure.integrity || failure.attempts >= 3 || now < failure.next))) continue;
        const request={abort:new AbortController(),survey};
        pending.set(key,request);
        void load(block,request.abort.signal).then(result => {
          if (pending.get(key)!==request) return;
          failures.delete(key);
          ready.set(key, result);
        }, (error: unknown) => {
          if (pending.get(key)!==request) return;
          failures.set(key, {
            attempts:(failure?.attempts ?? 0)+1, next:now+1000, integrity:error instanceof PreviewIntegrityError,
          });
        }).finally(() => {
          if (pending.get(key)===request) pending.delete(key);
        });
      }
      const terminal = [...failures.values()].some(failure => failure.integrity || failure.attempts >= 3);
      return { loaded: resident.size, pending: pending.size, failed: failures.size, terminal };
    },
  };
}
