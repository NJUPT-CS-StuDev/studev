const rotateHintKey = 'studev-world-rotate-hint';
const settleMs = 650;
const hintMs = 3200;

/** Only the standalone touch webpage owns fullscreen. Native hosts own their window. */
export function startMobileImmersive(game: Window, notify: (visible: boolean) => void) {
  const root = document.documentElement;
  if (!root.hasAttribute('data-world-fill') || root.hasAttribute('data-world-app-embed')) return;
  const portrait = matchMedia('(orientation: portrait)');
  let handled = false;
  try { handled = sessionStorage.getItem(rotateHintKey) !== null; } catch { /* Use memory in restricted storage. */ }
  let disposed = false;
  let entered = false;
  let attempted = false;
  let settle: number | undefined;
  let hide: number | undefined;

  const stopHint = () => {
    window.clearTimeout(settle);
    window.clearTimeout(hide);
    notify(false);
  };
  const remember = () => {
    handled = true;
    try { sessionStorage.setItem(rotateHintKey, '1'); } catch { /* Still one per page. */ }
  };
  const considerHint = () => {
    if (disposed || handled || !portrait.matches) return;
    // Orientation lock can settle before the viewport changes.
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (disposed || handled || !portrait.matches) return;
      remember();
      notify(true);
      hide = window.setTimeout(() => notify(false), hintMs);
    }, settleMs);
  };
  const onOrientation = () => { if (!portrait.matches) stopHint(); };
  const onFullscreen = () => {
    if (document.fullscreenElement === root) entered = true;
    else if (entered) { remember(); stopHint(); } // Back is intentional; do not suggest reentry.
  };
  const onTouchRelease = (event: PointerEvent) => {
    if (attempted || event.pointerType !== 'touch' || !event.isTrusted ||
        navigator.userActivation?.isActive === false) return;
    attempted = true;
    if (document.fullscreenElement) return;
    // A real touch release grants activation. Make the fullscreen request within it.
    void root.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      entered = true;
      if (disposed) return;
      if (document.fullscreenElement !== root) { remember(); return; }
      const orientation = screen.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
      return orientation?.lock?.('landscape');
    }).then(considerHint, considerHint);
  };
  document.addEventListener('fullscreenchange', onFullscreen);
  portrait.addEventListener('change', onOrientation);
  if (!document.fullscreenEnabled || typeof root.requestFullscreen !== 'function') considerHint();
  else game.addEventListener('pointerup', onTouchRelease, true);
  return () => {
    disposed = true;
    stopHint();
    game.removeEventListener('pointerup', onTouchRelease, true);
    portrait.removeEventListener('change', onOrientation);
    document.removeEventListener('fullscreenchange', onFullscreen);
  };
}
