import type { ReactNode } from 'react';
import { Button } from '@hicancan/linen-ui';
import { Again } from './Icons';

export function TextAction({ children, onClick, refresh = false, disabled = false, muted = false }: { children: ReactNode; onClick: () => void; refresh?: boolean; disabled?: boolean; muted?: boolean }) {
    return <Button variant="text" className={`text-action${muted ? ' subtle' : ''}`} onClick={onClick} disabled={disabled}>{refresh && <Again />}{children}</Button>;
}

export function Toggle({ on }: { on: boolean }) { return <span className={`toggle ${on ? 'on' : ''}`} />; }
