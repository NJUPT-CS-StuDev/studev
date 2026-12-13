import type { Group } from 'three/webgpu';
import type { Point } from './cameras';
export function attachCampusTrees(group:Group, treeRows:readonly unknown[], eye:Point):{trees:number; batches:number};
