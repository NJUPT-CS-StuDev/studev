import type { ComponentProps } from 'react';
import { Sheet as Surface } from '@hicancan/linen-ui';

export { replaceSheetRoute } from '@hicancan/linen-ui';

type Props = Omit<ComponentProps<typeof Surface>, 'layerClassName' | 'backLabel' | 'closeLabel'>;

export function Sheet(props: Props) {
    return <Surface {...props} layerClassName="sd" backLabel="返回" closeLabel="关闭" />;
}
