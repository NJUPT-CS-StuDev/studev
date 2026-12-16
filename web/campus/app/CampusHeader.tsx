import type { ReactNode } from 'react';
import MeApp from '../me/MeApp';
import { HeaderActions } from './HeaderActions';

/** The first row of a campus entry shares one account-aligned baseline on narrow screens. */
export function CampusHeader({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div className={`campus-header ${className}`}><div className="campus-header-main">{children}</div><CampusUtilities /></div>;
}

export function CampusUtilities() {
    return <span className="campus-account-slot">
        <HeaderActions />
        <MeApp placement="page" />
    </span>;
}
