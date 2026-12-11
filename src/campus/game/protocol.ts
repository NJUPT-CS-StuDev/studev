export const CHANNEL = 'studev:world:v1';
export const REVISION = /^[a-f0-9]{40}$/;
export const DIGEST = /^[a-f0-9]{64}$/;
export type Position = [number, number, number];
export const isPosition = (p: unknown): p is Position => Array.isArray(p) && p.length === 3
  && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 30_900);
export type State =
  | { type: 'progress'; fraction: number }
  | { type: 'invalid-place' | 'first-frame' | 'world-frame' | 'player-ready' }
  | { type: 'error'; reason: 'unavailable' | 'unsupported' }
  | { type: 'position'; phase: 'join' | 'move' | 'teleport'; position: Position };

export function parseState(value: unknown): State | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null;
  switch (value.type) {
    case 'first-frame': case 'world-frame': case 'invalid-place': case 'player-ready': return { type: value.type };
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
export function resolvePlace(index: unknown, id: string): Position | null {
  if (!index || typeof index !== 'object' || !('places' in index)) throw new Error('Invalid places index');
  const table = index.places;
  if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('Invalid places index');
  if (!Object.hasOwn(table, id)) return null;
  const p = (table as Record<string, unknown>)[id];
  if (!isPosition(p)) throw new Error('Invalid place position');
  return p;
}
