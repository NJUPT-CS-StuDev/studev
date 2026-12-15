import { Button, Row } from '@hicancan/linen-ui';
import { layers as words } from '../../../design/strings.json';
import { LAYER_ORDER } from '@/world/layers';
import { writePreferences, type Preferences } from '@/world/preferences';
import type { EventKind } from '@/world/events';
import { Sheet } from '@/ui/Sheet';

function move(kind: EventKind, by: number) {
    writePreferences(current => {
        const layers = [...(current.layers ?? LAYER_ORDER)];
        const at = layers.indexOf(kind);
        const to = at + by;
        if (at < 0 || !layers[to]) return current;
        [layers[at], layers[to]] = [layers[to]!, kind];
        return { ...current, layers };
    });
}

function show(kind: EventKind, selected: boolean) {
    writePreferences(current => ({
        ...current,
        hiddenLayers: LAYER_ORDER.filter(item => item === kind ? !selected : current.hiddenLayers?.includes(item)),
    }));
}

export function LayerSheet({ prefs, onClose }: { prefs: Preferences; onClose: () => void }) {
    const order = prefs.layers ?? LAYER_ORDER;
    return <Sheet title={words.title} onClose={onClose}>
        <p className="fine lead">{words.help}</p>
        {order.map((kind, i) => <Row key={kind}
            title={<label className="layer-name">
                <input type="checkbox" checked={!prefs.hiddenLayers?.includes(kind)} onChange={e => show(kind, e.target.checked)} />
                {words[kind]}
            </label>}
            trailing={<div className="layer-move">
                <Button variant="text" aria-label={words[kind] + words.up} disabled={i === 0} onClick={() => move(kind, -1)}>{words.up}</Button>
                <Button variant="text" aria-label={words[kind] + words.down} disabled={i === order.length - 1} onClick={() => move(kind, 1)}>{words.down}</Button>
            </div>}
        />)}
        <p className="fine">{words.reminders}</p>
        {order.some((key, i) => key !== LAYER_ORDER[i]) && <Button className="wide" onClick={() => writePreferences(({ layers, ...rest }) => rest)}>
            {words.reset}
        </Button>}
    </Sheet>;
}
