import { describe, expect, it } from 'vitest';
import { createWalkClock, walkStepSeconds } from './walk-clock';

describe('walking physics clock', () => {
  it('advances at 60 Hz at 30, 60 and 120 drawing frames per second', () => {
    for (const hz of [30, 60, 120]) {
      const clock = createWalkClock();
      let total = 0;
      for (let i = 0; i < hz * 2; i++) total += clock.advance(1000 / hz);
      expect(total * walkStepSeconds).toBe(2);
    }
  });
  it('has a three-step ceiling without a backlog across sustained slow frames', () => {
    const clock = createWalkClock();
    expect(clock.advance(8)).toBe(0);
    for (let i = 0; i < 161; i++) expect(clock.advance(400)).toBe(3);
    expect(clock.advance(1)).toBe(0);
    expect(clock.advance(8)).toBe(1);
    expect(clock.advance(1)).toBe(0);
  });
  it('carries the sub-step fraction through ordinary mixed intervals', () => {
    const clock = createWalkClock();
    expect([17, 8, 40, 5, 33].map(ms => clock.advance(ms))).toEqual([1, 0, 2, 1, 2]);
  });
  it('discards fractional time on leaving walk, and ignores invalid frame deltas', () => {
    const clock = createWalkClock();
    expect(clock.advance(15)).toBe(0);
    clock.reset();
    for (const delta of [-1, 0, Infinity, NaN]) expect(clock.advance(delta)).toBe(0);
    expect(clock.advance(2)).toBe(0);
    expect(clock.advance(15)).toBe(1);
  });
});
