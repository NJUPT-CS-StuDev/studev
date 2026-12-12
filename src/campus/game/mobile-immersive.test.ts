import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startMobileImmersive } from './mobile-immersive';

function setup({ embedded = false, full = true, upright = true } = {}) {
  const media = Object.assign(new EventTarget(), { matches: upright });
  const game = new EventTarget();
  const prefs = new Map<string, string>();
  const doc = Object.assign(new EventTarget(), { fullscreenEnabled: full, fullscreenElement: null as unknown,
    documentElement: { hasAttribute: (key: string) => key === 'data-world-fill' || embedded } });
  const enter = vi.fn(async () => {
    doc.fullscreenElement = doc.documentElement;
    doc.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.assign(doc.documentElement, { requestFullscreen: enter });
  const lock = vi.fn<() => Promise<void>>(async () => {});
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => prefs.get(key) ?? null, setItem: prefs.set.bind(prefs) });
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  vi.stubGlobal('screen', { orientation: { lock } });
  const visibility = vi.fn();
  const install = () => startMobileImmersive(game as unknown as Window, visibility);
  const lift = (trusted = true) => {
    const event = new Event('pointerup');
    Object.defineProperties(event, { pointerType: { value: 'touch' }, isTrusted: { value: trusted } });
    game.dispatchEvent(event);
  };
  const rotate = (portrait: boolean) => { media.matches = portrait; media.dispatchEvent(new Event('change')); };
  const exit = () => { doc.fullscreenElement = null; doc.dispatchEvent(new Event('fullscreenchange')); };
  return { install, visibility, lock, enter, lift, rotate, exit };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('standalone world portrait hint', () => {
  it('is nonpersistent on screen and shown only once in the tab', async () => {
    const a = setup({ full: false });
    const dispose = a.install();
    await vi.advanceTimersByTimeAsync(651);
    expect(a.visibility).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(3200);
    expect(a.visibility).toHaveBeenLastCalledWith(false);
    dispose?.();
    a.visibility.mockClear();
    a.install();
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.visibility).not.toHaveBeenCalledWith(true);
  });

  it('does not prompt until the first real gesture fails to rotate', async () => {
    const a = setup();
    a.lock.mockRejectedValue(new Error('not supported'));
    a.install();
    a.lift(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.enter).not.toHaveBeenCalled();
    expect(a.visibility).not.toHaveBeenCalled();
    a.lift();
    await vi.advanceTimersByTimeAsync(651);
    expect(a.lock).toHaveBeenCalledOnce();
    expect(a.visibility).toHaveBeenCalledWith(true);
    a.rotate(false);
    expect(a.visibility).toHaveBeenLastCalledWith(false);
  });

  it('suppresses the hint on successful rotation and after Back', async () => {
    const a = setup();
    a.lock.mockImplementation(async () => a.rotate(false));
    a.install();
    a.lift();
    await vi.advanceTimersByTimeAsync(1000);
    a.exit();
    a.rotate(true);
    a.lift();
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.enter).toHaveBeenCalledOnce();
    expect(a.visibility).not.toHaveBeenCalledWith(true);
  });

  it('does not engage in native hosts or prompt in landscape', async () => {
    const a = setup({ embedded: true, full: false });
    expect(a.install()).toBeUndefined();
    const b = setup({ upright: false, full: false });
    b.install();
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.visibility).not.toHaveBeenCalled();
    expect(b.visibility).not.toHaveBeenCalled();
  });
});
