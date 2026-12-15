import './menu.css';
import type { LucideIcon } from 'lucide-react';
import navigation from '../../../design/navigation.json';
import { Toggle } from '@/ui/Controls';
import { Chevron } from '@/ui/Icons';

type Item = { icon: LucideIcon; detail?: string; note?: string; warm?: () => void } &
    ({ href: string } | { open: () => void; checked?: boolean });

/** Entries follow the shared order. Only actions the current device and account offer are visible. */
export function Menu({ page, actions }: { page: keyof typeof navigation; actions: Record<string, Item | undefined> }) {
    return <div className="personal-menu">{navigation[page].map(group => {
        const links = group.flatMap(([id, label]) => {
            const item = id && actions[id];
            if (!item) return [];
            const Icon = item.icon;
            const content = <>
                <Icon size={18} strokeWidth={1.7} aria-hidden />
                <span className="menu-item">{label}{item.note && <small>{item.note}</small>}</span>
                {item.detail && <span className="menu-detail">{item.detail}</span>}
                {'checked' in item ? <Toggle on={!!item.checked} /> : <Chevron />}
            </>;
            if ('href' in item) return [<a className="menu-row" key={id} href={item.href}>{content}</a>];
            return [<button role={item.checked === undefined ? undefined : 'switch'} aria-checked={item.checked} data-action={id} className="menu-row" key={id} onPointerEnter={item.warm} onFocus={item.warm} onClick={item.open}>{content}</button>];
        });
        return links.length > 0 && <div className="menu-group" key={group[0]![0]}>{links}</div>;
    })}</div>;
}
