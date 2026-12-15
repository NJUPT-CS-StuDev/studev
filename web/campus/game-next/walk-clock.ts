export const walkStepSeconds = 1 / 60;
const stepMs = 1000 * walkStepSeconds;
const maxSteps = 3;
// Browser timestamps are fractional; this epsilon only corrects floating-point
// subtraction at a tick boundary, not a real deficit in elapsed time.
const epsilonMs = 1e-8;

export function createWalkClock() {
  let remainingMs = 0;
  return {
    reset() { remainingMs = 0; },
    alpha() { return remainingMs / stepMs; },
    advance(elapsedMs: number) {
      // Preserve the old 50 ms cap. Time beyond it is discarded, not queued.
      if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
      remainingMs += Math.min(50, elapsedMs);
      const steps = Math.min(maxSteps, Math.floor((remainingMs + epsilonMs) / stepMs));
      remainingMs = Math.max(0, remainingMs - steps * stepMs);
      return steps;
    },
  };
}
