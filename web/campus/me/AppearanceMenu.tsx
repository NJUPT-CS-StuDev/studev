import { useState } from 'react';
import { Button } from '@hicancan/linen-ui';
import { primary } from '../../../design/navigation.json';
import { ordering as words } from '../../../design/strings.json';
import { appearanceName, APPEARANCES, readAppearance, setAppearance } from '@/world/appearance';
import { OrderEditor } from '@/ui/OrderEditor';
import { Sheet } from '@/ui/Sheet';

const labels: Record<string, string> = Object.fromEntries(primary.slice(1).flat());
const defaults = { order: Object.keys(labels), hidden: primary[2]!.map(pair => pair[0]!) };

function displayed() {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.site-nav a[data-entry]')].slice(1);
    return { order: links.map(a => a.dataset.entry!), hidden: links.filter(a => a.hidden).map(a => a.dataset.entry!) };
}

export function AppearanceMenu({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
    const [theme, setTheme] = useState(readAppearance);
    const [nav, setNav] = useState(displayed);
    function save(next: typeof nav) {
        setNav(next);
        document.dispatchEvent(new CustomEvent('studev:navigation', { detail: next }));
    }
    const changed = nav.order.some((k, i) => k !== defaults.order[i] || nav.hidden.includes(k) !== defaults.hidden.includes(k));
    return <Sheet menu="appearance" title="外观" className="appearance-menu" onBack={onBack} onClose={onClose}>
        <div className="choice" role="group" aria-label="主题">{APPEARANCES.map(([value]) =>
            <button key={value} aria-pressed={value === theme} className={value === theme ? 'on' : ''}
                onClick={() => { setTheme(value); setAppearance(value); }}>{appearanceName[value]}</button>)}</div>
        <div className="order-heading"><strong>{words.title}</strong><span className="menu-detail">{words.pinned}</span></div>
        <OrderEditor {...nav} labels={labels} onOrder={order => save({ ...nav, order })} onHidden={hidden => save({ ...nav, hidden })} />
        {changed && <Button className="wide" onClick={() => save(defaults)}>{words.reset}</Button>}
    </Sheet>;
}
