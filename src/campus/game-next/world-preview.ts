import {decodeTreeInstances,readTreePalette,type TreeRow} from './tree-instances';
import southGatePhoto from './poses/south-gate-photo.json';
import { campusFrame, validTerrainBounds } from './campus-frame';
import { containsGround, constrainGroundStep } from './terrain-stream';
import { campusSightM, isInWalkSight } from './visibility';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createPreviewRuntime } from './runtime';
import { configureDaylight } from './lighting';
import { stepDirection, viewPose, type Point, type ViewMode } from './cameras';
import { chunkStream, distanceToBounds, PreviewIntegrityError, type Block, type Bounds } from './chunk-stream';

import { authoredGateModel, collisionForModels, installGateCollision, limitStep } from './authored-collision';

type Asset = { file: string; sha256: string };
type CameraPose = { position: Point; target: Point; vfov: number };
type Manifest = {
  cameras: Record<string, CameraPose>;
  preview_starts?: Record<string, CameraPose>;
  default_start?: string;
  collision_authoring?: unknown;
  tree_materials?: unknown;
  contact_audit_hull?: Asset;
  context: Asset;
  terrain: { bounds: Bounds; minimumUp: number };
  chunks: Block[];
  models: (Asset & { cameras?: string[]; position?: Point; bounds: Bounds })[];
};
type Context = { schema: string; trees?: unknown[]; tree_instances?: unknown; positions_enu: number[]; groups: { id: string; color: string; roughness?: number; support: boolean; indices: number[] }[] };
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
  let photoView = requested===southGatePhoto.id && !query.has('start');
  const named = photoView ? 'south-gate' : query.get('start') ?? (requested===null ? manifest.default_start ?? null : null);
  // Named player starts are separate from frozen screenshot cameras.
  // An explicit unknown start fails rather than silently walking from W1.
  const spawn = named === null ? manifest.cameras[id] :
    manifest.preview_starts && Object.hasOwn(manifest.preview_starts, named) ? manifest.preview_starts[named] : undefined;
  if (!spawn || ![spawn.position, spawn.target].every(point =>
    Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)) ||
    !(spawn.vfov > 10 && spawn.vfov < 120)) throw new Error('Invalid preview spawn');
  const terrain = manifest.terrain;
  if (!terrain || !validTerrainBounds(terrain.bounds) || !Number.isFinite(terrain.minimumUp))
    throw new Error('Invalid world ground bounds');
  const [west,north,east,south] = terrain.bounds;
  if (named!==null && (spawn.position[0]<west+2 || spawn.position[0]>east-2 ||
      spawn.position[2]<north+2 || spawn.position[2]>south-2))
    throw new Error('Preview spawn outside the ground');
  const contactAudit = import.meta.env.PUBLIC_WORLD_NEXT_CONTACT_AUDIT === '1' &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
  const shapeNames = new Map<number, string>();
  const steps:unknown[]=[];
  const scene = new THREE.Scene();
  const detailRoot=new THREE.Group(), overviewRoot=new THREE.Group();
  scene.add(detailRoot,overviewRoot);
  overviewRoot.visible=false;
  const camera = new THREE.PerspectiveCamera(photoView ? southGatePhoto.vfov : spawn.vfov, 1, 0.1, campusSightM);
  const overview = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 250);
  const light = configureDaylight(scene, renderer, { moment: new Date('2026-09-15T15:15:00+08:00'),
    latitude: 32.1136, longitude: 118.9283, profile: 'balanced' });
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  // The current declaration covers the gate, not the other model files.
  // Provenance is checked by staging; it does not switch runtime physics.
  const authoring = collisionForModels(manifest.collision_authoring, manifest.models);
  const authoredGate = authoring !== null;
  const noWalk = authoring ? installGateCollision(world, RAPIER, authoring) : [];
  const ktx = new KTX2Loader().setTranscoderPath(new URL('basis/', base).href).setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  const loadModel = async (ref: Manifest['models'][number]) => {
    const { scene: model } = await loader.parseAsync(await asset(ref), base.href);
    if (ref.position) model.position.fromArray(ref.position);
    return model;
  };
  const loadContext = async (ref: Asset) => JSON.parse(new TextDecoder().decode(await asset(ref))) as Context;
  const groundReady: Bounds[]=[];
  const treePalette=readTreePalette(manifest.tree_materials);
  const pendingTrees:{file:string;rows:TreeRow[]}[]=[];
  const drawnTreeTiles=new Set<string>();
  let treeRenderer: ReturnType<typeof import('./campus-trees.js').createCampusTrees>|undefined;
  let treeCount=0, treeBatches=0;
  function attachTrees(rows:readonly unknown[], eye:Point) {
    const {trees,batches}=treeRenderer!(detailRoot,rows,eye);
    treeCount+=trees; treeBatches+=batches;
    root.dataset.trees=JSON.stringify({trees:treeCount,batches:treeBatches});
  }
  const queuedSupport:{bounds:Bounds; install:()=>void}[]=[];
  const shadowBlocks:{bounds:Bounds; meshes:InstanceType<typeof THREE.Mesh>[]}[]=[];
  function attachContext(context: Context, isGround: boolean, requireSupport = false, atlas = false, block?:Block) {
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
    const shadowMeshes:InstanceType<typeof THREE.Mesh>[]=[];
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
      mesh.castShadow = !isGround && !atlas && !block;
      if(block && !isGround && !atlas) shadowMeshes.push(mesh);
      groupRoot.add(mesh);
      if (isGround && group.support) for (const index of group.indices) walkGround.push(index);
    }
    if (requireSupport && !walkGround.length) throw new Error('Empty walking support');
    if (isGround && walkGround.length) {
      // Welded support mesh; unsupported groups (water) remain visual only.
      // No independently placed visual chunk can create a false collision seam.
      let w=Infinity,n=Infinity,e=-Infinity,s=-Infinity;
      for(const index of walkGround) {
        const x=points[index*3]!, z=points[index*3+2]!;
        w=Math.min(w,x); n=Math.min(n,z); e=Math.max(e,x); s=Math.max(s,z);
      }
      const bounds:Bounds=[w,n,e,s];
      const install=()=>{
        const collider=world.createCollider(RAPIER.ColliderDesc.trimesh(points,new Uint32Array(walkGround)));
        if(contactAudit) shapeNames.set(collider.handle,block?.file??'ground.json');
        groundReady.push(bounds);
      };
      if(block) queuedSupport.push({bounds,install}); else install();
    }
    if(block && shadowMeshes.length) shadowBlocks.push({bounds:block.bounds,meshes:shadowMeshes});
    (atlas ? overviewRoot : detailRoot).add(groupRoot);
  }
  const auditHull = contactAudit && manifest.contact_audit_hull ?
    await loadModel({...manifest.contact_audit_hull,bounds:terrain.bounds}) : null;
  const attachModel = (model: InstanceType<typeof THREE.Group>, file: string) => {
    detailRoot.add(model);
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = !Array.isArray(node.material) && !node.material.transparent;
      node.receiveShadow = true;
    });
    if (authoredGate && file === authoredGateModel) return;
    const collision = auditHull && file==='teach2-south.glb' ? auditHull : model;
    collision.updateMatrixWorld(true);
    collision.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      // The other models still use their existing preview geometry.
      const attributes = node.geometry.getAttribute('position');
      const temporary = new THREE.Vector3();
      const vertices = new Float32Array(attributes.count * 3);
      for (let i = 0; i < attributes.count; i++) {
        temporary.fromBufferAttribute(attributes, i).applyMatrix4(node.matrixWorld).toArray(vertices, i * 3);
      }
      const indices = node.geometry.getIndex();
      const triangles = indices ? Uint32Array.from(indices.array) : Uint32Array.from({ length: attributes.count }, (_, i) => i);
      if (triangles.length >= 3) {
        const collider=world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, triangles));
        if(contactAudit) shapeNames.set(collider.handle,file+':'+node.name);
      }
    });
  };
  const spawnModels = manifest.models.filter(ref => named === null ? ref.cameras?.includes(id) :
    distanceToBounds(spawn.position[0], spawn.position[2], ref.bounds) <= 12 &&
    !(authoredGate && ref.file === authoredGateModel));
  const [ground, gltfs] = await Promise.all([loadContext(manifest.context), Promise.all(spawnModels.map(loadModel))]);
  attachContext(ground, true, true);
  gltfs.forEach((model,i) => attachModel(model,spawnModels[i]!.file));

  // Only a spawn outside the starting ground waits for its required support tile.
  // On the usual cold start, peripheral terrain and scenery are not eager assets.
  const terrainBlocks=manifest.chunks.filter(block=>block.kind==='terrain');
  const initialTiles=new Set<string>();
  const [spawnX,,spawnZ]=spawn.position;
  if (terrainBlocks.length && !groundReady.some(bounds=>containsGround(bounds,spawnX,spawnZ))) {
    const tile=terrainBlocks.find(block=>containsGround(block.bounds,spawnX,spawnZ));
    if (!tile) throw new Error('No published terrain tile at preview spawn');
    attachContext(await loadContext(tile),true);
    initialTiles.add(tile.file);
  }
  // Walking streams nearby blocks; overview also admits coarse terrain and skeleton,
  // but does not pull in distant authored-detail resources.
  const modelByFile = new Map(manifest.models.filter(model => !spawnModels.includes(model)).map(model => [model.file, {...model,kind:'authored' as const}]));
  const stream = chunkStream([...manifest.chunks.filter(ref=>!initialTiles.has(ref.file)), ...modelByFile.values()], async ref => {
    const model = modelByFile.get(ref.file);
    if(model) return {model:await loadModel(model),file:ref.file};
    const context=await loadContext(ref);
    if(ref.kind==='trees') {
      if(context.schema!=='world-three-context/v1' || context.positions_enu.length || context.groups.length)
        throw new Error('Unexpected geometry in visual tree tile');
      return {trees:{file:ref.file,rows:decodeTreeInstances(context.tree_instances)}};
    }
    return {context,ref};
  }, item => {
    if (item.model) attachModel(item.model,item.file);
    if (item.trees) pendingTrees.push(item.trees);
    if (item.context) attachContext(item.context,item.ref!.kind==='terrain',false,item.ref!.kind==='overview',item.ref);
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
  const streetFog=.00065;
  const setMode = (next: ViewMode) => {
    mode = next;
    // Atlas angle is from high above campus, not a street view through metres of haze.
    // Keep the same fog node and restore exactly the walking density on return.
    if (scene.fog instanceof THREE.FogExp2) scene.fog.density=next==='overview' ? 0 : streetFog;
    clear();
    root.dataset.viewMode = next;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === next));
    if (directions) directions.hidden = next !== 'walk';
  };
  for (const button of modes) {
    button.disabled = false;
    button.addEventListener('click', () => {
      if (photoView) {
        photoView=false;
        delete root.dataset.fixedCamera;
        camera.up.set(0,1,0);
        camera.fov=spawn.vfov;
        camera.updateProjectionMatrix();
      }
      setMode(button.dataset.mode === 'overview' ? 'overview' : 'walk');
    });
  }
  setMode('walk');
  if(photoView) root.dataset.fixedCamera=southGatePhoto.id;
  // Only list supported package starts; changing starts deliberately restarts the walk.
  const starts=root.querySelector<HTMLDetailsElement>('[data-world-starts]');
  if (starts && manifest.preview_starts) {
    for (const link of starts.querySelectorAll<HTMLAnchorElement>('[data-start-id]')) {
      const key=link.dataset.startId!;
      const declared=Object.hasOwn(manifest.preview_starts,key) ? manifest.preview_starts[key] : undefined;
      if (!declared || !Array.isArray(declared.position) || declared.position.length!==3 ||
          !declared.position.every(Number.isFinite)) continue;
      const [x,,z]=declared.position;
      if (x<west+2 || x>east-2 || z<north+2 || z>south-2) continue;
      const href = new URL(location.href);
      href.searchParams.delete('camera');
      href.searchParams.set('start',key);
      link.href=href.href;
      link.hidden=false;
      starts.hidden=false;
    }
  }
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  root.addEventListener('keydown', event => {
    const k = event.key.toLowerCase();
    if (photoView || event.target !== canvas || mode !== 'walk' || !pressed.has(k)) return;
    event.preventDefault();
    keys.add(k);
  });
  addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
  canvas.addEventListener('blur', () => keys.clear());
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-key]')) {
    button.addEventListener('pointerdown', event => {
      if (photoView || mode !== 'walk' || !button.dataset.key) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, button.dataset.key);
    });
    button.addEventListener('lostpointercapture', event => fingers.delete(event.pointerId));
  }
  let drag: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener('pointerdown', event => {
    if (photoView || mode !== 'walk' || drag || event.button > 0) return;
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
  // Loopback-only experiment. Both policies use the production frame cap.
  const auditParams = new URLSearchParams(location.search);
  const physicsMode = contactAudit ? auditParams.get('physics') : null;
  const fixedAudit = physicsMode === 'fixed' || physicsMode === 'fix60' || physicsMode === 'fix120';
  const commonWarmup = contactAudit && auditParams.has('commonWarmup');
  const alignTimestep = physicsMode === 'aligned' || physicsMode === 'fix60' || physicsMode === 'fix120';
  let warmed = false;
  const auditHeadlessStep = contactAudit && auditParams.has('physicsOnly');
  const fixedStep = 1 / (physicsMode === 'fix60' ? 60 : 120);
  const stepBudget = Math.round(.05 / fixedStep);
  let bank = 0;
  const auditFrames:number[][] = [];
  const auditDeltas = contactAudit ?
    (window as Window & { worldAuditDeltas?: number[] }).worldAuditDeltas : undefined;
  renderer.onDeviceLost = () => {
    renderer.setAnimationLoop(null);
    status.textContent = root.dataset.failure ?? '';
    status.hidden = false;
  };
  let overviewAspect=0;
  let treesScheduled=false, presented=false;
  let sightKey='', visible:((bounds:Bounds)=>boolean)|undefined;
  let lastShadow='';

  renderer.setAnimationLoop(now => {
    const rawDt = Math.max(0, (now - previous) / 1000);
    const dt = Math.min(.05, auditDeltas && held('w','arrowup') ?
      (auditDeltas[auditFrames.length] ?? 0) : rawDt);
    previous = now;
    if (mode === 'walk' && !photoView && dt > 0) {
      const foot=body.translation();
      const waiting=queuedSupport.findIndex(({bounds})=>distanceToBounds(foot.x,foot.z,bounds)<=42);
      if(waiting>=0) queuedSupport.splice(waiting,1)[0]!.install();
      const [dx,dz] = stepDirection(yaw, held('d','arrowright') - held('a','arrowleft'),
        held('w','arrowup') - held('s','arrowdown'));
      const t = contactAudit ? performance.now() : 0;
      const moving = contactAudit && !!(dx || dz);
      let firstSolverDt:number|undefined;
      const step = (dt:number,warm=false) => {
        if (warm || alignTimestep) world.timestep = dt;
        firstSolverDt ??= world.timestep;
        velocity = Math.max(-15, velocity - 9.81 * dt);
        const point = body.translation();
        const x = warm ? 0 : dx*2.6*dt, z = warm ? 0 : dz*2.6*dt;
        const groundFraction=(dx:number,dz:number)=>terrainBlocks.length
          ? constrainGroundStep(groundReady,point.x,point.z,dx,dz,radius+.02) : 1;
        const inputFraction = Math.min(groundFraction(x,z),limitStep(noWalk,point,x,z));
        walker.computeColliderMovement(capsule, { x:x*inputFraction, y:velocity*dt, z:z*inputFraction });
        const movement = walker.computedMovement();
        // Rapier's slide can have a different direction from the requested motion.
        const fraction = Math.min(groundFraction(movement.x,movement.z),limitStep(noWalk,point,movement.x,movement.z));
        if (contactAudit && (x || z) && steps.length < 20000) {
          const contacts=[];
          for(let i=0;i<walker.numComputedCollisions();i++){
            const hit=walker.computedCollision(i);
            if(!hit) continue;
            contacts.push({shape:shapeNames.get(hit.collider?.handle??-1)??'explicit',
              at:hit.witness1,normal:hit.normal1,toi:hit.toi});
          }
          steps.push({dt,at:point,intent:[x,z],movement,fractions:[inputFraction,fraction],
            grounded:walker.computedGrounded(),contacts});
          if(steps.length % 12 === 0) root.dataset.contactAudit=JSON.stringify(steps.slice(-240));
        }
        const [w,n,e,s] = terrain.bounds;
        body.setNextKinematicTranslation({ x:Math.max(w+2, Math.min(e-2, point.x+movement.x*fraction)),
          y:point.y+movement.y, z:Math.max(n+2, Math.min(s-2, point.z+movement.z*fraction)) });
        world.timestep = dt;
        world.step();
        // Recover only below the entire published terrain, not below the starting district.
        if (body.translation().y < terrain.minimumUp - 8) {
          body.setTranslation(home, false);
          body.setNextKinematicTranslation(home);
          velocity = 0;
        }
        if (walker.computedGrounded()) velocity = 0;
      };
      let count = 1;
      if (commonWarmup && !warmed) {
        for (let i=0;i<30;i++) step(1/120,true);
        warmed=true;
        root.dataset.auditWarm = JSON.stringify({steps:30,dt:1/120,at:body.translation(),velocity});
        count=0;
      } else if (commonWarmup && !moving) count=0;
      else if (fixedAudit) {
        bank += dt;
        count = Math.min(stepBudget, Math.floor((bank + 1e-10) / fixedStep));
        bank = Math.max(0, bank - count * fixedStep);
        for (let i = 0; i < count; i++) step(fixedStep);
      } else step(dt);
      if (moving && auditFrames.length < 4096) {
        auditFrames.push([rawDt,dt,count,performance.now()-t,firstSolverDt??0,bank]);
        (window as Window & { worldAuditFrames?: number[][] }).worldAuditFrames = auditFrames;
      }
    } else bank = 0;
    const pos = body.translation();
    const eye: Point = [pos.x,pos.y-centerHeight+eyeHeight,pos.z];
    // An authored atlas is a separate render set, not overlapping detail or physics.
    const sx=photoView ? southGatePhoto.position[0]! : pos.x;
    const sz=photoView ? southGatePhoto.position[2]! : pos.z;
    const syaw=photoView ? Math.atan2(southGatePhoto.target[0]!-sx,sz-southGatePhoto.target[2]!) : yaw;
    const nextSight=[Math.round(sx),Math.round(sz),Math.round(syaw*100),camera.aspect].join(',');
    if(nextSight!==sightKey) {
      sightKey=nextSight;
      visible=bounds=>isInWalkSight(sx,sz,bounds,{yaw:syaw,verticalFov:camera.fov,aspect:camera.aspect});
    }
    if(presented) {
      const loading=stream.tick(sx,sz,52,now,mode==='overview',mode==='walk' ? visible : undefined);
      const encoded=JSON.stringify(loading);
      if(root.dataset.blocks!==encoded) root.dataset.blocks=encoded;
      if(loading.terminal && refresh) refresh.hidden=false;
    }
    const shadowKey=[Math.round(pos.x/4),Math.round(pos.z/4),shadowBlocks.length].join(',');
    if(shadowKey!==lastShadow) {
      lastShadow=shadowKey;
      for(const {bounds,meshes} of shadowBlocks) {
        const casts=distanceToBounds(pos.x,pos.z,bounds)<110;
        for(const mesh of meshes) mesh.castShadow=casts;
      }
    }
    const showAtlas=mode==='overview' && overviewRoot.children.length>0;
    if(overviewRoot.visible!==showAtlas) {
      overviewRoot.visible=showAtlas; detailRoot.visible=!showAtlas;
      root.dataset.overviewLayers=showAtlas?'atlas':'detail';
    }
    // Keep the same browser simulation and streaming, but avoid SwiftShader
    // driving every frame above the 50 ms cap in the isolated cadence probe.
    if (auditHeadlessStep && presented) {
      // First frame was drawn; this mode measures the controller, not rendering.
    } else if (mode === 'overview') {
      if (overviewAspect !== camera.aspect) {
        overviewAspect=camera.aspect;
        const {x,z,halfX,halfZ}=campusFrame(terrain.bounds,overviewAspect);
        const y=Math.max(home.y+60,terrain.minimumUp+Math.max(2*halfZ, 125));
        overview.left=-halfX; overview.right=halfX;
        overview.top=halfZ; overview.bottom=-halfZ;
        overview.far=y-terrain.minimumUp+16;
        overview.up.set(0,0,-1);
        overview.position.set(x,y,z);
        overview.lookAt(x,terrain.minimumUp,z);
        overview.updateProjectionMatrix();
        root.dataset.overviewBounds=JSON.stringify([x-halfX,z-halfZ,x+halfX,z+halfZ]);
      }
      light.syncShadowCamera(overview);
      renderer.render(scene, overview);
    } else if (photoView) {
      camera.up.fromArray(southGatePhoto.up);
      camera.position.fromArray(southGatePhoto.position);
      camera.lookAt(new THREE.Vector3().fromArray(southGatePhoto.target));
      light.syncShadowCamera(camera);
      renderer.render(scene,camera);
    } else {
      const pose = viewPose(eye, yaw, pitch, 'walk');
      camera.position.fromArray(pose.position);
      camera.up.fromArray(pose.up);
      camera.lookAt(...pose.target);
      light.syncShadowCamera(camera);
      renderer.render(scene, camera);
    }
    presented=true;
    if (!treesScheduled && (Array.isArray(ground.trees) || manifest.chunks.some(ref=>ref.kind==='trees'))) {
      treesScheduled=true;
      // Same post-first-frame path as the starter trees, shared across tiles.
      void import('./campus-trees.js').then(({createCampusTrees})=>{
        treeRenderer=createCampusTrees(treePalette);
        if(Array.isArray(ground.trees)) attachTrees(ground.trees,spawn.position);
      }).catch(error=>console.error('World preview trees:',error));
    }
    if(treeRenderer && mode==='walk' && pendingTrees.length) {
      const item=pendingTrees.shift()!;
      attachTrees(item.rows,[sx,eye[1],sz]);
      drawnTreeTiles.add(item.file);
      root.dataset.treeTiles=JSON.stringify([...drawnTreeTiles]);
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
