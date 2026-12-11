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
      if (state.type === 'player-ready') {
        setShown(true);
        frame.current?.focus({ preventScroll: true });
        window.dispatchEvent(new Event('studev:settled'));
      }
      if (state.type === 'error') setError(state.reason);
      if (state.type === 'invalid-place') setInvalid(state.reason);
      if (state.type === 'progress') setFraction(state.fraction);
      window.dispatchEvent(new CustomEvent('studev:world-state', { detail: state }));
    };
    window.addEventListener('message', receive);
    setMounted(true);
    return () => window.removeEventListener('message', receive);
  }, []);
  const retry = () => { setShown(false); setFraction(undefined); setInvalid(null); setError(null); setAttempt(n => n+1); };
  return <section className="world-game" aria-label={copy.gameTitle}>
    {mounted && <iframe data-world-engine key={attempt} ref={frame} src="/world/runtime/" title={copy.gameTitle}
        allow="cross-origin-isolated; fullscreen; autoplay; gamepad" allowFullScreen />}
    {(!shown || error) && <div className="world-game-status" role="status" aria-live="polite">
      <span>{error ? copy[error] : copy.loading}</span>
      {!error && <progress value={fraction} max={1} aria-label={copy.loading} />}
      {error === 'unavailable' && <button type="button" onClick={retry}>{copy.retry}</button>}
    </div>}
    {invalid && <p className="world-game-notice" role="status">{copy.arrival[invalid]}</p>}
  </section>;
}
