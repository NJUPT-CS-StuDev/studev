import type { Mesh, MeshStandardMaterial, WebGPURenderer } from 'three/webgpu';
import { diffuseColor, float, materialEmissive, mrt, normalView, texture, vec4 } from 'three/tsl';

// Portable material contract from the appearance export. Red is the standard
// glTF AO channel; do not replace it or multiply the indirect term by AO again.
export function bindBakedIndirect(renderer: WebGPURenderer, mesh: Mesh): number {
  const source = mesh.material;
  if (Array.isArray(source)) return 0;
  const surface = source as MeshStandardMaterial;
  if (!surface.aoMap && source.userData.campusBounce !== 'gba-sqrt-v1') return 0;
  const material = (source as typeof source & { isNodeMaterial?: boolean }).isNodeMaterial
    ? source : renderer.library.fromMaterial(surface);
  if (!material) throw new Error('Unsupported baked light receiver');
  // Normal RGB stays unchanged; alpha instructs GTAO to retain the already
  // authored AO at this pixel instead of applying a second visibility mask.
  (material as typeof material & { mrtNode: unknown }).mrtNode = mrt({ normal:vec4(normalView,float(0)) });
  mesh.material = material;
  if (source.userData.campusBounce !== 'gba-sqrt-v1') return 0;
  if (!mesh.geometry.hasAttribute('uv1') || surface.aoMap?.channel !== 1 ||
    !['', 'srgb-linear'].includes(surface.aoMap.colorSpace) || source.transparent) {
    throw new Error('Invalid linear UV1 indirect light atlas');
  }
  const bounce = texture(surface.aoMap).gba;
  (material as typeof material & { emissiveNode: unknown }).emissiveNode =
    materialEmissive.add(diffuseColor.rgb.mul(bounce.mul(bounce)));
  return 1;
}
