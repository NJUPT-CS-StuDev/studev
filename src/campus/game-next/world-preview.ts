import { stickVector } from './stick';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createPreviewRuntime } from './runtime';
import { configureDaylight } from './lighting';
import { overviewFrame, stepDirection, viewPose, type Point, type ViewMode } from './cameras';
import { chunkStream, type Block, type Bounds } from './chunk-stream';

type Asset = { file: string; sha256: string };
type Manifest = {
  cameras: Record<string, { position: Point; target: Point; vfov: number }>;
  context: Asset;
  terrain: { bounds: Bounds; minimumUp: number };
  chunks: Block[];
  models: (Asset & { cameras?: string[]; position?: Point; bounds: Bounds })[];
};
type Context = { schema: string; positions_enu: number[]; groups: { id: string; color: string; roughness?: number; support: boolean; indices: number[] }[] };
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
  const id = requested && Object.hasOwn(manifest.cameras, requested) ? requested : 'W1';
  const spawn = manifest.cameras[id];
  if (!spawn) throw new Error('Missing preview spawn');
  const terrain = manifest.terrain;
  if (!terrain || terrain.bounds.length !== 4 || !terrain.bounds.every(Number.isFinite) ||
      terrain.bounds[2] - terrain.bounds[0] <= 4 || terrain.bounds[3] - terrain.bounds[1] <= 4 ||
      !Number.isFinite(terrain.minimumUp)) throw new Error('Invalid world ground bounds');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(spawn.vfov, 1, 0.1, 235);
  const overview = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 250);
  const light = configureDaylight(scene, renderer, { moment: new Date('2026-09-15T15:15:00+08:00'),
    latitude: 32.1136, longitude: 118.9283, profile: 'balanced' });
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const ktx = new KTX2Loader().setTranscoderPath(new URL('basis/', base).href).setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  const loadModel = async (ref: Manifest['models'][number]) => {
    const { scene: model } = await loader.parseAsync(await asset(ref), base.href);
    if (ref.position) model.position.fromArray(ref.position);
    return model;
  };
  const loadContext = async (ref: Asset) => JSON.parse(new TextDecoder().decode(await asset(ref))) as Context;
  function attachContext(context: Context, isGround: boolean) {
    if (context.schema !== 'world-three-context/v1' || context.positions_enu.length % 3 !== 0) {
      throw new Error('Invalid preview context');
    }
    const points = new Float32Array(context.positions_enu.length);
    for (let i = 0; i < points.length; i += 3) {
      const east = context.positions_enu[i], north = context.positions_enu[i + 1], up = context.positions_enu[i + 2];
      if (east === undefined || north === undefined || up === undefined ||
        ![east, north, up].every(Number.isFinite)) throw new Error('Invalid preview coordinates');
      points[i] = east;
      points[i + 1] = up;
      points[i + 2] = -north;
    }
    const walkGround: number[] = [];
    const positions = new THREE.BufferAttribute(points, 3);
    const groupRoot = new THREE.Group();
    for (const group of context.groups) {
      if (!group.indices.length) continue;
      if (group.indices.length % 3 || group.indices.some(i => !Number.isInteger(i) || i < 0 || i >= positions.count)) {
        throw new Error('Invalid preview indices');
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', positions);
      geometry.setIndex(group.indices);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color:group.color, roughness:group.roughness ?? .87, flatShading:true,
      }));
      mesh.receiveShadow = true;
      mesh.castShadow = !isGround;
      groupRoot.add(mesh);
      if (isGround && group.support) for (const index of group.indices) walkGround.push(index);
    }
    if (isGround) {
      // One welded build product, with unsupported groups (water) excluded.
      // No independently placed visual chunk can create a false collision seam.
      if (!walkGround.length) throw new Error('Empty walking support');
      world.createCollider(RAPIER.ColliderDesc.trimesh(points, new Uint32Array(walkGround)));
    }
    scene.add(groupRoot);
  }
  const attachModel = (model: InstanceType<typeof THREE.Group>) => {
    scene.add(model);
    model.updateMatrixWorld(true);
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = !Array.isArray(node.material) && !node.material.transparent;
      node.receiveShadow = true;
      // Prototype only: production still needs the separately authored collision blocks.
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
  };
  const spawnModels = manifest.models.filter(ref => ref.cameras?.includes(id));
  const [ground, gltfs] = await Promise.all([loadContext(manifest.context), Promise.all(spawnModels.map(loadModel))]);
  attachContext(ground, true);
  for (const model of gltfs) attachModel(model);

  // Base ground covers both views. Appearance blocks are fetched by distance
  // from the live eye, including the other authored building when approached.
  const modelByFile = new Map(manifest.models.filter(model => !spawnModels.includes(model)).map(model => [model.file, model]));
  const stream = chunkStream([...manifest.chunks, ...modelByFile.values()], async ref => {
    const model = modelByFile.get(ref.file);
    return model ? { model:await loadModel(model) } : { context:await loadContext(ref) };
  }, item => {
    if (item.model) attachModel(item.model);
    if (item.context) attachContext(item.context, false);
  });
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
  const stick = root.querySelector<HTMLElement>('[data-world-stick]');
  let grip: number | undefined;
  let stickX = 0, stickY = 0;
  let drag: { id: number; x: number; y: number } | undefined;
  const release = (node: HTMLElement | null, pointer?: number) => {
    if (node && pointer !== undefined && node.hasPointerCapture(pointer)) node.releasePointerCapture(pointer);
  };
  const resetStick = () => {
    const pointer = grip;
    grip = undefined;
    stickX = stickY = 0;
    release(stick, pointer);
    stick?.style.removeProperty('--stick-x');
    stick?.style.removeProperty('--stick-y');
  };
  const clear = () => {
    keys.clear();
    resetStick();
    const pointer = drag?.id;
    drag = undefined;
    release(canvas, pointer);
  };
  const modes = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mode]'));
  const setMode = (next: ViewMode) => {
    mode = next;
    clear();
    root.dataset.viewMode = next;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === next));
    if (stick) stick.hidden = next !== 'walk';
  };
  for (const button of modes) {
    button.disabled = false;
    button.addEventListener('click', () => setMode(button.dataset.mode === 'overview' ? 'overview' : 'walk'));
  }
  setMode('walk');
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  addEventListener('studev:world-visibility', event => {
    if ((event as CustomEvent<{active:boolean}>).detail?.active === false) clear();
  });
  root.addEventListener('keydown', event => {
    const k = event.key.toLowerCase();
    if (event.target !== canvas || mode !== 'walk' || !pressed.has(k)) return;
    event.preventDefault();
    keys.add(k);
  });
  addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  canvas.addEventListener('blur', () => keys.clear());
  if (stick) {
    const steer = (event: PointerEvent) => {
      if (grip !== event.pointerId) return;
      const box = stick.getBoundingClientRect();
      const travel = box.width * .32;
      [stickX, stickY] = stickVector(event.clientX - box.left - box.width / 2,
        event.clientY - box.top - box.height / 2, travel);
      stick.style.setProperty('--stick-x', `${stickX * travel}px`);
      stick.style.setProperty('--stick-y', `${stickY * travel}px`);
    };
    stick.addEventListener('pointerdown', event => {
      if (mode !== 'walk' || grip !== undefined || event.button !== 0) return;
      event.preventDefault();
      grip = event.pointerId;
      stick.setPointerCapture(grip);
      steer(event);
    });
    stick.addEventListener('pointermove', steer);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      stick.addEventListener(type, event => { if (grip === event.pointerId) resetStick(); });
  }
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
  const held = (a: string, b: string) => Number(keys.has(a) || keys.has(b));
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
      const [dx,dz] = stepDirection(yaw, held('d','arrowright') - held('a','arrowleft') + stickX,
        held('w','arrowup') - held('s','arrowdown') - stickY);
      velocity = Math.max(-15, velocity - 9.81 * dt);
      walker.computeColliderMovement(capsule, { x:dx*2.6*dt, y:velocity*dt, z:dz*2.6*dt });
      const movement = walker.computedMovement();
      const point = body.translation();
      const [w,n,e,s] = terrain.bounds;
      body.setNextKinematicTranslation({ x:Math.max(w+2, Math.min(e-2, point.x+movement.x)),
        y:point.y+movement.y, z:Math.max(n+2, Math.min(s-2, point.z+movement.z)) });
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
    const loading = stream.tick(pos.x, pos.z, mode === 'overview' ? 115 : 52, now);
    const encoded = JSON.stringify(loading);
    if (root.dataset.blocks !== encoded) root.dataset.blocks = encoded;
    if (mode === 'overview') {
      const view = overviewFrame(eye, camera.aspect, terrain.bounds);
      const [x,y,z] = view.center;
      overview.left = -view.halfX;
      overview.right = view.halfX;
      overview.top = view.halfZ;
      overview.bottom = -view.halfZ;
      overview.far = Math.max(125, y + 60 - terrain.minimumUp + 8);
      overview.up.set(0, 0, -1);
      overview.position.set(x,y+60,z);
      overview.lookAt(x,y,z);
      overview.updateProjectionMatrix();
      light.syncShadowCamera(overview);
      renderer.render(scene, overview);
    } else {
      const pose = viewPose(eye, yaw, pitch, 'walk');
      camera.position.fromArray(pose.position);
      camera.up.fromArray(pose.up);
      camera.lookAt(...pose.target);
      light.syncShadowCamera(camera);
      renderer.render(scene, camera);
    }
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
