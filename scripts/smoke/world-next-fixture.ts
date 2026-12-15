import { createPreviewRuntime } from '../../web/campus/game-next/runtime';

async function run() {
  if (crossOriginIsolated || typeof SharedArrayBuffer !== 'undefined') {
    throw new Error('The fixture must run without origin isolation or SharedArrayBuffer');
  }
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const { THREE, RAPIER, renderer } = await createPreviewRuntime(canvas, location.search.includes('webgl'));
  renderer.setPixelRatio(1);
  const gpu = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x223344);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 40);
    camera.position.set(0, 1, 4);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xe07a47 }));
    scene.add(mesh, new THREE.HemisphereLight(0xffffff, 0x888888, 2));
    renderer.setSize(128, 128);
    if (gpu) {
      // Software Vulkan in some headless builds cannot present a swapchain.
      // Read an actual rendered WebGPU image instead; never count init alone.
      const target = new THREE.RenderTarget(128, 128);
      try {
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        const bytes = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 128, 128) as Uint8Array;
        let orange = 0;
        for (let i = 0; i < bytes.length; i += 4) {
          if ((bytes[i] ?? 0) > (bytes[i + 2] ?? 0) + 24) orange++;
        }
        document.body.dataset.foreground = String(orange);
      } finally {
        renderer.setRenderTarget(null);
        target.dispose();
      }
    } else renderer.render(scene, camera);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    // Test a real contact, not a constructor or no-op position assertion.
    const floor = world.createCollider(RAPIER.ColliderDesc.cuboid(4, 0.2, 4).setTranslation(0, -0.2, 0));
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2, 0));
    const foot = world.createCollider(RAPIER.ColliderDesc.ball(0.25), body);
    for (let n = 0; n < 180; ++n) world.step();
    const height = body.translation().y;
    if (Math.abs(height - 0.25) > 0.035) throw new Error(`unexpected support: ${height}`);
    let touching = false;
    world.contactPair(floor, foot, () => { touching = true; });
    if (!touching) throw new Error('Rapier did not report support contact');
    document.body.dataset.height = String(height);
    document.body.dataset.backend = gpu ? 'webgpu' : 'webgl2';
    document.body.dataset.result = 'ok';
  } finally {
    world.free();
  }
}

void run().catch((error: unknown) => { document.body.dataset.result = String(error); throw error; });
