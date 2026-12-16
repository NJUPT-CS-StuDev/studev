import type { IconName } from '@hicancan/linen-ui';
import source from '../../../design/navigation.json';

type Entry = [id: string, label: string, icon: IconName];
export const navigation = source as { [Page in keyof typeof source]: Entry[][] };
export const primaryIcons: Record<string, IconName> = Object.fromEntries(navigation.primary.flat().map(([id, , icon]) => [id, icon]));
