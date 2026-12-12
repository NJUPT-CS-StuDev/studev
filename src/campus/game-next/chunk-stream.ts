export type Bounds = readonly [west: number, north: number, east: number, south: number];
export type Block = { file: string; sha256: string; bounds: Bounds };

export function distanceToBounds(x: number, z: number, bounds: Bounds) {
  return Math.hypot(Math.max(bounds[0] - x, 0, x - bounds[2]), Math.max(bounds[1] - z, 0, z - bounds[3]));
}

// Bound concurrent downloads and attach one prepared chunk per rendered frame.
// A completed chunk is retained for this small pilot; camera swaps share the cache.
export function chunkStream<T>(blocks: readonly Block[], load: (ref: Block) => Promise<T>, attach: (item: T) => void) {
  const pending = new Set<string>();
  const resident = new Set<string>();
  const failures = new Map<string, { attempts: number; next: number }>();
  const ready = new Map<string, T>();
  return {
    tick(x: number, z: number, radius: number, now: number) {
      const candidates = blocks.map(block => ({ block, distance: distanceToBounds(x, z, block.bounds) }))
        .filter(({ distance }) => distance <= radius)
        .sort((a, b) => a.distance - b.distance || a.block.file.localeCompare(b.block.file));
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
          (failure && (failure.attempts >= 3 || now < failure.next))) continue;
        pending.add(key);
        void load(block).then(result => {
          failures.delete(key);
          ready.set(key, result);
        }, () => {
          failures.set(key, { attempts: (failure?.attempts ?? 0) + 1, next: now + 1000 });
        }).finally(() => pending.delete(key));
      }
      return { loaded: resident.size, pending: pending.size, failed: failures.size };
    },
  };
}
