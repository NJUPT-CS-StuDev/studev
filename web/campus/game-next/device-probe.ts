import { createPreviewRuntime } from './runtime';

type Backend = 'auto' | 'webgpu' | 'webgl2';
const WARMUP = 2_000;
const SAMPLE = 10_000;
const p = (values: number[], q: number) => values[Math.ceil(values.length * q) - 1] ?? null;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

async function run(canvas: HTMLCanvasElement, output: HTMLElement) {
  const selected = new URL(location.href).searchParams.get('backend');
  const requested: Backend = selected === 'webgpu' || selected === 'webgl2' ? selected : 'auto';
  const params = {
    requested, userAgent: navigator.userAgent, crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
  };
  const update = (fields: object) => { output.textContent = JSON.stringify({ ...params, ...fields }, null, 2); };
  update({ status: 'initializing' });
  let error: string | null = null;
  const onReject = (event: PromiseRejectionEvent) => { error = errorText(event.reason); };
  addEventListener('unhandledrejection', onReject);
  try {
    const { THREE, RAPIER, renderer } = await createPreviewRuntime(canvas, requested === 'webgl2');
    const active = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
    if (requested !== 'auto' && requested !== active) {
      renderer.dispose();
      update({ status: 'unsupported', active });
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xa4d0df);
    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 90);
    scene.add(new THREE.HemisphereLight(0xf8fbff, 0x666550, 2));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(25, 25), new THREE.MeshStandardMaterial({ color: 0x607351 }));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshStandardMaterial({ color: 0xebe2c9, roughness: 0.82 });
    const blocks = new THREE.InstancedMesh(geometry, material, 64);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < blocks.count; i++) {
      const h = 0.5 + (i % 5) * 0.55;
      matrix.makeScale(1, h, 1).setPosition(i % 8 * 1.5 - 5.25, h / 2, Math.floor(i / 8) * 1.5 - 5.25);
      blocks.setMatrixAt(i, matrix);
    }
    scene.add(blocks);
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const floor = world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.2, 10).setTranslation(0, -0.2, 0));
    const rigid = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0));
    const ball = world.createCollider(RAPIER.ColliderDesc.ball(0.25), rigid);
    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff6930 }));
    scene.add(ballMesh);
    const widths = { cssWidth:0, cssHeight:0, bufferWidth:0, bufferHeight:0 };
    function resize() {
      const rect = canvas.getBoundingClientRect();
      const { width, height } = rect;
      if (!(width > 0 && height > 0)) return false;
      if (widths.cssWidth === width && widths.cssHeight === height) return false;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      Object.assign(widths, { cssWidth: width, cssHeight: height, bufferWidth: canvas.width, bufferHeight: canvas.height });
      return true;
    }
    if (!resize()) throw new Error('Canvas has no layout area');
    let invalid = document.hidden;
    renderer.onDeviceLost = info => { error = info.message || 'Graphics device lost'; };
    const onVisibility = () => { if (document.hidden) invalid = true; };
    document.addEventListener('visibilitychange', onVisibility);
    const intervals: number[] = [];
    let start: number | null = null, past: number | null = null, elapsed = 0, future = 0, measured = false;
    try {
      await new Promise<void>((resolve, reject) => {
        const sample = (now: number) => {
          try {
            if (error) throw new Error(error);
            if (resize() && start !== null) invalid = true;
            start ??= now;
            const delta = past === null ? 0 : now - past;
            past = now;
            elapsed = now - start;
            future += Math.min(100, delta);
            while (future >= 1000 / 60) { world.step(); future -= 1000 / 60; }
            const xyz = rigid.translation();
            ballMesh.position.set(xyz.x, xyz.y, xyz.z);
            camera.position.set(Math.sin(elapsed / 6000) * 10.5, 6, Math.cos(elapsed / 6000) * 10.5);
            camera.lookAt(0, 0, 0);
            renderer.render(scene, camera);
            if (elapsed >= WARMUP) {
              if (!measured) { measured = true; update({ status: 'sampling', active, ...widths }); }
              else intervals.push(delta);
            }
            if (elapsed >= WARMUP + SAMPLE) resolve();
            else requestAnimationFrame(sample);
          } catch (cause) { reject(cause); }
        };
        requestAnimationFrame(sample);
      });
      let supported = false;
      world.contactPair(floor, ball, () => { supported = true; });
      const y = rigid.translation().y;
      const duration = intervals.reduce((sum, value) => sum + value, 0);
      intervals.sort((a,b) => a - b);
      update({ status: invalid ? 'invalidated' : error ? 'error' : 'complete', active, ...widths, error,
        supportContact: supported, supportHeightM: y, submissionCount: intervals.length,
        sampleDurationMs: duration, submissionsPerSecond: duration ? 1000 * intervals.length / duration : null,
        p50SubmissionIntervalMs: p(intervals, .5), p95SubmissionIntervalMs: p(intervals, .95) });
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
      world.free();
    }
  } catch (cause) {
    update({ status: 'error', error: errorText(cause) });
  } finally {
    removeEventListener('unhandledrejection', onReject);
  }
}

const canvas = document.querySelector('canvas');
const output = document.querySelector<HTMLElement>('[data-pilot-output]');
if (canvas && output) void run(canvas, output);
