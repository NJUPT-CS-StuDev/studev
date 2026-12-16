import './menu.css';
import { LineIcon, Row, RowGroup } from '@hicancan/linen-ui';
import { navigation } from '@/world/navigation';

type Item = { detail?: string; note?: string; warm?: () => void } &
    ({ href: string } | { open: () => void; checked?: boolean });

/** The shared entry supplies the title, icon and position. Availability follows the device and account. */
export function Menu({ page, actions }: { page: keyof typeof navigation; actions: Record<string, Item | undefined> }) {
    return navigation[page].map(group => {
        const links = group.flatMap(([id, title, icon]) => {
            const item = actions[id];
            if (!item) return [];
            const action = 'href' in item ? { href: item.href } : { onClick: item.open, checked: item.checked };
            return [<Row key={id} title={title} leading={<LineIcon name={icon} />} action={id} {...action}
                detail={item.note} value={item.detail} warm={item.warm} />];
        });
        return links.length > 0 && <RowGroup key={group[0]![0]}>{links}</RowGroup>;
    });
}
