import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createPreviewRuntime } from './runtime';
import { configureDaylight } from './lighting';
import { overviewFrame, stepDirection, viewPose, type Point, type ViewMode } from './cameras';
import { chunkStream, distanceToBounds, PreviewIntegrityError, type Block, type Bounds } from './chunk-stream';

import { authoredGateModel, installGateCollision, limitStep, parseCollisionAuthoring } from './authored-collision';

type Asset = { file: string; sha256: string };
type CameraPose = { position: Point; target: Point; vfov: number };
type Manifest = {
  cameras: Record<string, CameraPose>;
  preview_starts?: Record<string, CameraPose>;
  collision_authoring?: unknown;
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
  if (hash !== ref.sha256) throw new PreviewIntegrityError('Preview asset checksum mismatch');
  return bytes;
}

async function start(root: HTMLElement, canvas: HTMLCanvasElement, status: HTMLElement) {
  const refresh = root.querySelector<HTMLElement>('[data-preview-refresh]');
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
  const query = new URLSearchParams(location.search);
  const requested = query.get('camera');
  const id = requested && Object.hasOwn(manifest.cameras, requested) ? requested : 'W1';
  const named = query.get('start');
  // Named player starts are separate from frozen screenshot cameras.
  // An explicit unknown start fails rather than silently walking from W1.
  const spawn = named === null ? manifest.cameras[id] :
    manifest.preview_starts && Object.hasOwn(manifest.preview_starts, named) ? manifest.preview_starts[named] : undefined;
  if (!spawn || ![spawn.position, spawn.target].every(point =>
    Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)) ||
    !(spawn.vfov > 10 && spawn.vfov < 120)) throw new Error('Invalid preview spawn');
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
  // The current declaration covers the gate, not the other model files.
  // Provenance is checked by staging; it does not switch runtime physics.
  const authoring = parseCollisionAuthoring(manifest.collision_authoring);
  const authoredGate = authoring !== null;
  if (authoredGate && !manifest.models.some(ref => ref.file === authoredGateModel))
    throw new Error('Authored gate collision without a gate model');
  const noWalk = authoring ? installGateCollision(world, RAPIER, authoring) : [];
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
  const attachModel = (model: InstanceType<typeof THREE.Group>, file: string) => {
    scene.add(model);
    model.updateMatrixWorld(true);
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = !Array.isArray(node.material) && !node.material.transparent;
      node.receiveShadow = true;
      if (authoredGate && file === authoredGateModel) return;
      // The other models still use their existing preview geometry.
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
  const spawnModels = manifest.models.filter(ref => named === null ? ref.cameras?.includes(id) :
    distanceToBounds(spawn.position[0], spawn.position[2], ref.bounds) <= 12 &&
    !(authoredGate && ref.file === authoredGateModel));
  const [ground, gltfs] = await Promise.all([loadContext(manifest.context), Promise.all(spawnModels.map(loadModel))]);
  attachContext(ground, true);
  gltfs.forEach((model,i) => attachModel(model,spawnModels[i]!.file));

  // Base ground covers both views. Appearance blocks are fetched by distance
  // from the live eye, including the other authored building when approached.
  const modelByFile = new Map(manifest.models.filter(model => !spawnModels.includes(model)).map(model => [model.file, model]));
  const stream = chunkStream([...manifest.chunks, ...modelByFile.values()], async ref => {
    const model = modelByFile.get(ref.file);
    return model ? { model:await loadModel(model), file:ref.file } : { context:await loadContext(ref) };
  }, item => {
    if (item.model) attachModel(item.model,item.file);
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
      const point = body.translation();
      const x = dx*2.6*dt, z = dz*2.6*dt;
      const inputFraction = limitStep(noWalk,point,x,z);
      walker.computeColliderMovement(capsule, { x:x*inputFraction, y:velocity*dt, z:z*inputFraction });
      const movement = walker.computedMovement();
      // Rapier's slide can have a different direction from the requested motion.
      const fraction = limitStep(noWalk,point,movement.x,movement.z);
      const [w,n,e,s] = terrain.bounds;
      body.setNextKinematicTranslation({ x:Math.max(w+2, Math.min(e-2, point.x+movement.x*fraction)),
        y:point.y+movement.y, z:Math.max(n+2, Math.min(s-2, point.z+movement.z*fraction)) });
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
    if (loading.terminal && refresh) refresh.hidden = false;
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
const refresh = root?.querySelector<HTMLElement>('[data-preview-refresh]');
refresh?.querySelector('button')?.addEventListener('click', () => location.reload());
if (root && canvas && status) {
  void start(root, canvas, status).catch(error => {
    if (error instanceof PreviewIntegrityError && refresh) refresh.hidden = false;
    console.error('World preview:', error);
    status.textContent = root.dataset.failure ?? '';
    status.hidden = false;
  });
}
