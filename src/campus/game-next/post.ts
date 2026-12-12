import * as THREE from 'three/webgpu';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { float, mix, mrt, normalView, output, pass, vec4 } from 'three/tsl';

/**
 * Dynamic contact shadow approximation, not indirect lighting.
 * Default it off for an AO/indirect bake comparison: real baked shadowing
 * should not be multiplied twice. This does not mutate authored materials.
 */
export function createContactPass(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, options: { respectBakedAo?: boolean } = {}) {
  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({ output, normal: vec4(normalView, float(1)) }));
  const normals = scenePass.getTextureNode('normal');
  const image = scenePass.getTextureNode('output');
  const depth = scenePass.getTextureNode('depth');
  const occlusion = ao(depth, normals, camera);
  occlusion.resolutionScale = 0.5;
  occlusion.radius.value = 0.95;
  occlusion.samples.value = 16;
  occlusion.thickness.value = 0.28;
  occlusion.distanceFallOff.value = 0.72;
  // Screen-space occlusion has no information about offscreen geometry.
  // Limit the attenuation to preserve sunlit surfaces and thin edges.
  const amount = options.respectBakedAo ? normals.a.mul(0.42) : float(0.42);
  const attenuation = mix(float(1), occlusion.getTextureNode().r, amount);
  const combined = vec4(image.rgb.mul(attenuation), image.a);
  // PostProcessing is also the compatible class name on the pinned r180
  // diagnostic harness. It handles final tone mapping and output transfer.
  const pipeline = new THREE.PostProcessing(renderer, combined);
  return { render: () => pipeline.render(), dispose() { pipeline.dispose(); occlusion.dispose(); scenePass.dispose(); } };
}
