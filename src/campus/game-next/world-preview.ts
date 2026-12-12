import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createPreviewRuntime } from './runtime';
import { configureDaylight } from './lighting';
import { stepDirection, viewPose, type Point, type ViewMode } from './cameras';

type Asset = { file: string; sha256: string };
type Manifest = {
  cameras: Record<string, { position: Point; target: Point; vfov: number }>;
  context: Asset;
  models: (Asset & { cameras?: string[]; position?: Point })[];
};
type Context = { schema: string; positions_enu: number[]; groups: { id: string; color: string; indices: number[] }[] };
const base = new URL('/world/next/assets/', location.origin);
const backend = new URLSearchParams(location.search).get('backend');
const pressed = new Set(['w','a','s','d','arrowup','arrowleft','arrowdown','arrowright']);
const eyeHeight = 1.6;

function vec(point: Point, offset = 0) { return { x: point[0], y: point[1] + offset, z: point[2] }; }

async function asset(ref: Asset) {
  if (!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:json|glb)$/i.test(ref.file)) throw new Error('Invalid asset path');
  const response = await fetch(new URL(ref.file, base));
  if (!response.ok) throw new Error('Preview asset unavailable');
  const bytes = await response.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
  if (hash !== ref.sha256) throw new Error('Preview asset checksum mismatch');
  return bytes;
}

async function start(root: HTMLElement, canvas: HTMLCanvasElement, status: HTMLElement) {
  const manifestRequest = fetch(new URL('manifest.json', base)).then(async response => {
    if (!response.ok) throw new Error('Preview manifest unavailable');
    return await response.json() as Manifest;
  });
  const [{ THREE, RAPIER, renderer }, manifest] = await Promise.all([
    createPreviewRuntime(canvas, backend === 'webgl2'),
    manifestRequest,
  ]);
  const active = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  if (backend === 'webgpu' && active !== backend) { renderer.dispose(); throw new Error('WebGPU unavailable'); }
  const requested = new URLSearchParams(location.search).get('camera');
  const id = requested === 'P4' ? requested : 'W1';
  const spawn = manifest.cameras[id];
  if (!spawn) throw new Error('Missing preview spawn');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(spawn.vfov, 1, 0.1, 235);
  configureDaylight(scene, renderer, { moment: new Date('2026-09-15T15:15:00+08:00'),
    latitude: 32.1136, longitude: 118.9283, profile: 'balanced' });
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const ktx = new KTX2Loader().setTranscoderPath(new URL('basis/', base).href).setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  const models = manifest.models.filter(ref => !ref.cameras || ref.cameras.includes(id));
  if (!models.length) throw new Error('Missing preview model');
  const [ground, gltfs] = await Promise.all([
    asset(manifest.context).then(bytes => JSON.parse(new TextDecoder().decode(bytes)) as Context),
    Promise.all(models.map(async ref => {
      const { scene: model } = await loader.parseAsync(await asset(ref), base.href);
      if (ref.position) model.position.fromArray(ref.position);
      return model;
    })),
  ]).finally(() => ktx.dispose());
  if (ground.schema !== 'world-three-context/v1' || ground.positions_enu.length % 3 !== 0) throw new Error('Invalid preview ground');
  const points = new Float32Array(ground.positions_enu.length);
  for (let i = 0; i < points.length; i += 3) {
    const east = ground.positions_enu[i], north = ground.positions_enu[i + 1], up = ground.positions_enu[i + 2];
    if (east === undefined || north === undefined || up === undefined ||
      ![east, north, up].every(Number.isFinite)) throw new Error('Invalid preview coordinates');
    points[i] = east;
    points[i + 1] = up;
    points[i + 2] = -north;
  }
  const walkGround: number[] = [];
  const positions = new THREE.BufferAttribute(points, 3);
  for (const group of ground.groups) {
    if (!group.indices.length) continue;
    if (group.indices.length % 3 || group.indices.some(i => !Number.isInteger(i) || i < 0 || i >= positions.count)) {
      throw new Error('Invalid preview indices');
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', positions);
    geometry.setIndex(group.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: group.color, flatShading: true }));
    mesh.receiveShadow = true;
    scene.add(mesh);
    // The welded context is a prototype. Water is never standing support.
    if (!group.id.startsWith('water')) for (const index of group.indices) walkGround.push(index);
  }
  world.createCollider(RAPIER.ColliderDesc.trimesh(points, new Uint32Array(walkGround)));
  for (const model of gltfs) {
    scene.add(model);
    model.updateMatrixWorld(true);
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = !Array.isArray(node.material) && !node.material.transparent;
      node.receiveShadow = true;
      // Prototype only: architecture meshes are static obstacles. Production consumes authored collision blocks.
      const attributes = node.geometry.getAttribute('position');
      const temporary = new THREE.Vector3();
      const vertices = new Float32Array(attributes.count * 3);
      for (let i = 0; i < attributes.count; i++) {
        temporary.fromBufferAttribute(attributes, i).applyMatrix4(node.matrixWorld).toArray(vertices, i * 3);
      }
      const indices = node.geometry.getIndex();
      const triangles = indices ? Uint32Array.from(indices.array) : Uint32Array.from({ length: attributes.count }, (_, i) => i);
      if (triangles.length >= 3) world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, triangles));
    });
  }
  const halfHeight = .54;
  const radius = .28;
  const centerHeight = halfHeight + radius;
  const supportEye = new RAPIER.Ray(vec(spawn.position, 1), { x:0,y:-1,z:0 });
  // Query pipelines are populated at the first step.
  world.step();
  const support = world.castRay(supportEye, 5, true);
  if (!support) throw new Error('No physical support at preview spawn');
  const foot = supportEye.pointAt(support.timeOfImpact);
  const home = { x: foot.x, y: foot.y + centerHeight + .025, z: foot.z };
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(home.x, home.y, home.z));
  const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius), body);
  const walker = world.createCharacterController(.02);
  walker.enableSnapToGround(.25);
  walker.enableAutostep(.18, .24, false);

  let yaw = Math.atan2(spawn.target[0] - spawn.position[0], spawn.position[2] - spawn.target[2]);
  let pitch = 0;
  let mode: ViewMode = 'walk';
  const keys = new Set<string>();
  const fingers = new Map<number, string>();
  const clear = () => { keys.clear(); fingers.clear(); };
  const modes = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mode]'));
  const directions = root.querySelector<HTMLElement>('[data-directions]');
  const setMode = (next: ViewMode) => {
    mode = next;
    clear();
    root.dataset.viewMode = next;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === next));
    if (directions) directions.hidden = next !== 'walk';
  };
  for (const button of modes) {
    button.disabled = false;
    button.addEventListener('click', () => setMode(button.dataset.mode === 'overview' ? 'overview' : 'walk'));
  }
  setMode('walk');
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  root.addEventListener('keydown', event => {
    const k = event.key.toLowerCase();
    if (event.target !== canvas || mode !== 'walk' || !pressed.has(k)) return;
    event.preventDefault();
    keys.add(k);
  });
  addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  canvas.addEventListener('blur', () => keys.clear());
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-key]')) {
    button.addEventListener('pointerdown', event => {
      if (mode !== 'walk' || !button.dataset.key) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, button.dataset.key);
    });
    button.addEventListener('lostpointercapture', event => fingers.delete(event.pointerId));
  }
  let drag: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener('pointerdown', event => {
    if (mode !== 'walk' || drag || event.button > 0) return;
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, x:event.clientX, y:event.clientY };
  });
  canvas.addEventListener('lostpointercapture', event => { if (drag?.id === event.pointerId) drag = undefined; });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId || mode !== 'walk') return;
    yaw += (event.clientX - drag.x) * .005;
    pitch = Math.max(-1.35, Math.min(1.35, pitch - (event.clientY - drag.y) * .005));
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  const held = (a: string, b: string) => Number(keys.has(a) || keys.has(b) || [...fingers.values()].includes(a));
  const size = new ResizeObserver(() => {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  });
  size.observe(canvas);
  let previous = performance.now();
  let velocity = 0;
  renderer.onDeviceLost = () => {
    renderer.setAnimationLoop(null);
    status.textContent = root.dataset.failure ?? '';
    status.hidden = false;
  };
  renderer.setAnimationLoop(now => {
    const dt = Math.min(.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    if (mode === 'walk' && dt > 0) {
      const [dx,dz] = stepDirection(yaw, held('d','arrowright') - held('a','arrowleft'),
        held('w','arrowup') - held('s','arrowdown'));
      velocity = Math.max(-15, velocity - 9.81 * dt);
      walker.computeColliderMovement(capsule, { x:dx*2.6*dt, y:velocity*dt, z:dz*2.6*dt });
      const movement = walker.computedMovement();
      const point = body.translation();
      body.setNextKinematicTranslation({ x:point.x+movement.x, y:point.y+movement.y, z:point.z+movement.z });
      world.timestep = dt;
      world.step();
      // Return to supported spawn if the walker steps out of the small checkpoint.
      if (body.translation().y < home.y - 16) {
        body.setTranslation(home, false);
        body.setNextKinematicTranslation(home);
        velocity = 0;
      }
      if (walker.computedGrounded()) velocity = 0;
    }
    const pos = body.translation();
    const eye: Point = [pos.x,pos.y-centerHeight+eyeHeight,pos.z];
    const pose = viewPose(eye, yaw, pitch, mode);
    camera.position.fromArray(pose.position);
    camera.up.fromArray(pose.up);
    camera.lookAt(...pose.target);
    renderer.render(scene, camera);
    status.hidden = true;
    root.dataset.backend = active;
    root.dataset.eye = eye.join(',');
  });
}

const root = document.querySelector<HTMLElement>('[data-world-next]');
const canvas = root?.querySelector('canvas');
const status = root?.querySelector<HTMLElement>('[data-status]');
if (root && canvas && status) {
  void start(root, canvas, status).catch(error => {
    console.error('World preview:', error);
    status.textContent = root.dataset.failure ?? '';
    status.hidden = false;
  });
}
