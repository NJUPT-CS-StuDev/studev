import { useEffect, useRef, useState } from 'react';
import strings from '../../../design/strings.json';
import { readCachedAccount } from '../../platform/client/auth-status';
import { CHANNEL, parseState, playerLabel, type ArrivalReason } from './protocol';
import './game.css';

const copy = strings.world;
export default function WorldGame() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [mounted, setMounted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [fraction, setFraction] = useState<number | undefined>(undefined);
  const [shown, setShown] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const checked = useRef(false);
  const [invalid, setInvalid] = useState<ArrivalReason | null>(null);
  const [error, setError] = useState<'unsupported' | 'unavailable' | null>(null);
  useEffect(() => {
    if (!window.crossOriginIsolated || !window.isSecureContext || typeof SharedArrayBuffer === 'undefined') {
      setError('unsupported'); return;
    }
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow
          || event.data?.channel !== CHANNEL) return;
      if (event.data.type === 'ready') {
        const at = new URL(location.href).searchParams.get('at');
        frame.current!.contentWindow!.postMessage({ channel: CHANNEL, type: 'launch',
          at, nickname: playerLabel(readCachedAccount()?.nickname, copy.guest) }, location.origin);
        return;
      }
      const state = parseState(event.data);
      if (!state) return;
      // A progress/frame can only come from this iframe after its world digest matched.
      // Keep hints out of old survival packs and outside of the canvas once play begins.
      if (!checked.current && (state.type === 'progress' || state.type === 'first-frame')) {
        checked.current = true;
        const mode = frame.current?.contentDocument?.body.dataset.worldLaunchMode;
        if (mode && JSON.parse(mode)?.creative_mode === true)
          setHint(matchMedia('(pointer:coarse)').matches ? copy.creativeTouch : copy.creativeKeys);
      }
      if (state.type === 'player-ready') {
        setShown(true);
        // Touch-first browsers play like a game: full screen, held in landscape.
        // Browsers grant full screen only on a user gesture, and a touch counts as one
        // when the finger lifts, not when it lands; the orientation lock needs full
        // screen. So the first lift in the game asks for both, once: leaving full
        // screen is respected. Where either is refused (iPhone Safari), the page
        // still fills the viewport.
        const root = document.documentElement;
        if (root.hasAttribute('data-world-fill') && !root.hasAttribute('data-world-app-embed')
            && document.fullscreenEnabled && !document.fullscreenElement)
          frame.current?.contentWindow?.addEventListener('pointerup', () => {
            if (document.fullscreenElement) return;
            root.requestFullscreen({ navigationUI: 'hide' })
              .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
              .catch(() => {});
          }, { once: true, capture: true });
        frame.current?.focus({ preventScroll: true });
        window.dispatchEvent(new Event('studev:settled'));
      }
      if (state.type === 'error') { setError(state.reason); setHint(null); }
      if (state.type === 'invalid-place') setInvalid(state.reason);
      if (state.type === 'progress') setFraction(state.fraction);
      window.dispatchEvent(new CustomEvent('studev:world-state', { detail: state }));
    };
    window.addEventListener('message', receive);
    setMounted(true);
    return () => window.removeEventListener('message', receive);
  }, []);
  const retry = () => { checked.current = false; setHint(null); setShown(false); setFraction(undefined); setInvalid(null); setError(null); setAttempt(n => n+1); };
  return <section className="world-game" aria-label={copy.gameTitle}>
    {mounted && <iframe data-world-engine key={attempt} ref={frame} src="/world/runtime/" title={copy.gameTitle} aria-describedby={hint ? 'world-controls-help' : undefined}
        allow="cross-origin-isolated; fullscreen; autoplay; gamepad" allowFullScreen />}
    {hint && <span id="world-controls-help" hidden>{hint}</span>}
    {(!shown || error) && <div className="world-game-status" role="status" aria-live="polite">
      <span>{error ? copy[error] : copy.loading}</span>
      {!error && hint && <small className="world-game-help">{hint}</small>}
      {!error && <progress value={fraction} max={1} aria-label={copy.loading} />}
      {error === 'unavailable' && <button type="button" onClick={retry}>{copy.retry}</button>}
    </div>}
    {invalid && <p className="world-game-notice" role="status">{copy.arrival[invalid]}</p>}
  </section>;
}
