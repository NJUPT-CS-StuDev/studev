export const CHANNEL = 'studev:world:v1';
export const REVISION = /^[a-f0-9]{40}$/;
export const DIGEST = /^[a-f0-9]{64}$/;
export type Position = [number, number, number];
export const isPosition = (p: unknown): p is Position => Array.isArray(p) && p.length === 3
  && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 30_900);
export const arrivalReasons = ['unknown-id', 'outside-grid', 'reference-only', 'unsafe-support', 'blocked-arrival', 'arrival-unloaded'] as const;
export type ArrivalReason = (typeof arrivalReasons)[number];
const isArrivalReason = (v: unknown): v is ArrivalReason => arrivalReasons.some(r => r === v);
export type State =
  | { type: 'progress'; fraction: number }
  | { type: 'first-frame' | 'world-frame' | 'player-ready' }
  | { type: 'invalid-place'; reason: ArrivalReason }
  | { type: 'error'; reason: 'unavailable' | 'unsupported' }
  | { type: 'position'; phase: 'join' | 'move' | 'teleport'; position: Position };

export function parseState(value: unknown): State | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null;
  switch (value.type) {
    case 'first-frame': case 'world-frame': case 'player-ready': return { type: value.type };
    case 'invalid-place':
      if ('reason' in value && isArrivalReason(value.reason)) return { type: 'invalid-place', reason: value.reason };
      break;
    case 'progress':
      if ('fraction' in value && typeof value.fraction === 'number' && Number.isFinite(value.fraction)
        && value.fraction >= 0 && value.fraction <= 1) return { type: 'progress', fraction: value.fraction };
      break;
    case 'error':
      if ('reason' in value && (value.reason === 'unavailable' || value.reason === 'unsupported'))
        return { type: 'error', reason: value.reason };
      break;
    case 'position':
      if ('position' in value && isPosition(value.position) && 'phase' in value
        && (value.phase === 'join' || value.phase === 'move' || value.phase === 'teleport'))
        return { type: 'position', position: value.position, phase: value.phase };
  }
  return null;
}

export function playerLabel(raw: unknown, guest: string): string {
  if (typeof raw !== 'string') return guest;
  // Newlines/control characters are not permissible in a Luanti settings entry.
  return [...raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim()].slice(0, 64).join('') || guest;
}
export type WorldRelease = { schema: 1; engine: string; world: string; places: string; bridge: string };
export function parseRelease(value: unknown): WorldRelease {
  const v = value as Partial<WorldRelease> | null;
  if (!v || v.schema !== 1 || typeof v.engine !== 'string' || !REVISION.test(v.engine)
    || ![v.world,v.places,v.bridge].every(hash => typeof hash === 'string' && DIGEST.test(hash)))
    throw new Error('Invalid world release');
  return v as WorldRelease;
}
type LinkResult = { position: Position } | { reason: ArrivalReason };
const dict = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function arrivalIndex(index: unknown, worldSha: string) {
  if (!dict(index) || index.format !== 'studev-world-arrivals/1' || !dict(index.source)
    || index.source.worldSha256 !== worldSha || !DIGEST.test(worldSha)
    || !dict(index.places) || !dict(index.unavailable)) throw new Error('Invalid world arrival index');
  return { places: index.places, unavailable: index.unavailable };
}

function lookup(index: ReturnType<typeof arrivalIndex>, id: string): LinkResult {
  if (Object.hasOwn(index.places, id)) {
    const p = index.places[id];
    if (Object.hasOwn(index.unavailable, id) || !isPosition(p) || !p.every(Number.isInteger))
      throw new Error('Invalid world arrival');
    return { position: p };
  }
  if (!Object.hasOwn(index.unavailable, id)) return { reason: 'unknown-id' };
  const reason = index.unavailable[id];
  if (reason !== 'outside-grid' && reason !== 'reference-only' && reason !== 'unsafe-support')
    throw new Error('Invalid world arrival exclusion');
  return { reason };
}

/** Only the versioned index built against this exact world may select a landing voxel. */
export function resolvePlace(index: unknown, id: string, worldSha: string): LinkResult {
  return lookup(arrivalIndex(index, worldSha), id);
}

/** Reuse runtime validation. Never advertise a reference point, malformed voxel or conflicting ID. */
export function destinationIds(value: unknown, worldSha: string): ReadonlySet<string> {
  const index = arrivalIndex(value, worldSha);
  const ids = Object.keys(index.places);
  for (const id of ids) lookup(index, id);
  return new Set(ids);
}
