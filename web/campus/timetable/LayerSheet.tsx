import { Button } from '@hicancan/linen-ui';
import { layers as words } from '../../../design/strings.json';
import { LAYER_ORDER } from '@/world/layers';
import { writePreferences, type Preferences } from '@/world/preferences';
import { OrderEditor } from '@/ui/OrderEditor';
import { Sheet } from '@/ui/Sheet';

export function LayerSheet({ prefs, onClose, onBack }: { prefs: Preferences; onBack?: () => void; onClose: () => void }) {
    const order = prefs.layers ?? LAYER_ORDER;
    return <Sheet menu="layers" title={words.title} onBack={onBack} onClose={onClose}>
        <p className="fine lead">{words.help}</p>
        <OrderEditor labels={words} order={order} hidden={prefs.hiddenLayers ?? []}
            onOrder={layers => writePreferences(current => ({ ...current, layers }))}
            onHidden={hidden => writePreferences(current => ({ ...current, hiddenLayers: LAYER_ORDER.filter(key => hidden.includes(key)) }))} />
        <p className="fine">{words.reminders}</p>
        {order.some((key, i) => key !== LAYER_ORDER[i]) && <Button className="wide" onClick={() => writePreferences(({ layers, ...rest }) => rest)}>
            {words.reset}
        </Button>}
    </Sheet>;
}
