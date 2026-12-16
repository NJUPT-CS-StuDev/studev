import { Button, LineIcon, Row, type IconName } from '@hicancan/linen-ui';
import { ordering as words } from '../../../design/strings.json';

type Props<K extends string> = {
    order: readonly K[];
    hidden: readonly K[];
    labels: Record<K, string>;
    icons?: Record<K, IconName>;
    onOrder: (order: K[]) => void;
    onHidden: (hidden: K[]) => void;
};

export function OrderEditor<K extends string>({ order, hidden, labels, icons, onOrder, onHidden }: Props<K>) {
    function move(at: number, by: number) {
        const next = [...order];
        [next[at], next[at + by]] = [next[at + by]!, next[at]!];
        onOrder(next);
    }
    return order.map((id, i) => <Row key={id} className="order-row"
        title={<label className="order-name">
            <input type="checkbox" checked={!hidden.includes(id)}
                onChange={e => onHidden(e.target.checked ? hidden.filter(k => k !== id) : [...hidden, id])} />
            {icons && <LineIcon name={icons[id]} />}{labels[id]}
        </label>}
        trailing={<div className="order-move">
            <Button variant="text" aria-label={labels[id] + words.up} disabled={i === 0} onClick={() => move(i, -1)}><LineIcon name="ArrowUp" size={17} /></Button>
            <Button variant="text" aria-label={labels[id] + words.down} disabled={i === order.length - 1} onClick={() => move(i, 1)}><LineIcon name="ArrowDown" size={17} /></Button>
        </div>}
    />);
}
