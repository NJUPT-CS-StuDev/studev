import type { Group } from 'three/webgpu';
import type { Point } from './cameras';
import type { TreePalette } from './tree-instances';
export function createCampusTrees(palette?:TreePalette): (group:Group, treeRows:readonly unknown[], eye:Point)=>{trees:number; batches:number};
