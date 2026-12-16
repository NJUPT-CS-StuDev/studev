import type { ComponentProps } from 'react';
import { Panel } from '@hicancan/linen-ui';

export function Dialog(props: Omit<ComponentProps<typeof Panel>, 'className' | 'closeLabel'>) {
    return <Panel {...props} className="cw-dialog" closeLabel="关闭" />;
}
