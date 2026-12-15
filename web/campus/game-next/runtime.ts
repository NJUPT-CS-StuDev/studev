/**
 * The preview needs neither isolation nor shared memory. Keep GPU and physics
 * loading on this route; the current world must not fetch these dependencies.
 */
export async function createPreviewRuntime(canvas: HTMLCanvasElement, forceWebGL = false) {
  const [THREE, { default: RAPIER }] = await Promise.all([
    import('three/webgpu'),
    import('@dimforge/rapier3d-compat'),
  ]);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL });
  try {
    await Promise.all([renderer.init(), RAPIER.init()]);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
  return { THREE, RAPIER, renderer };
}
