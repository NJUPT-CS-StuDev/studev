import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { color, dot, mix, positionWorldDirection, smoothstep, vec3 } from 'three/tsl';
import { solarEus } from './sun';

export type DaylightProfile = 'daylight' | 'contrast' | 'balanced';
type DaylightLevels = { fill: number; sun: number; exposure: number };
type DaylightOptions = { moment: Date; latitude: number; longitude: number; profile?: DaylightProfile;
  levels?: Partial<DaylightLevels> };

const profiles = {
  daylight: { fill: 0.60, sun: 2.95, exposure: 1.12 },
  contrast: { fill: 0.29, sun: 4.40, exposure: 1.12 },
  balanced: { fill: 0.43, sun: 4.40, exposure: 1.12 },
} satisfies Record<DaylightProfile, DaylightLevels>;
export function configureDaylight(scene: THREE.Scene, renderer: THREE.WebGPURenderer, options: DaylightOptions) {
  const profile = options.profile ?? 'daylight';
  const levels: DaylightLevels = { ...profiles[profile] };
  const bounds = { fill: [0, 2], sun: [0, 10], exposure: [0.2, 3] } as const;
  for (const key of ['fill', 'sun', 'exposure'] as const) {
    const v = options.levels?.[key];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < bounds[key][0] || v > bounds[key][1]) throw new RangeError('Invalid daylight ' + key);
    levels[key] = v;
  }
  const sunPosition = solarEus(options.moment, options.latitude, options.longitude);
  const [east, up, south] = sunPosition.eus;
  const toSun = new THREE.Vector3(east, up, south);
  const daylight = THREE.MathUtils.smoothstep(up, 0, 0.28);
  const sky = new THREE.Color('#6ba7dd'), horizon = new THREE.Color('#cfdee8');
  const visibleSun = smoothstep(0.955, 1.0, dot(positionWorldDirection, vec3(east, up, south)));
  const skyGradient = mix(color(horizon), color(sky), smoothstep(0, 0.84, positionWorldDirection.y));
  scene.backgroundNode = mix(skyGradient, color('#fdf0d7'), visibleSun.mul(0.27 * daylight));
  scene.fog = new THREE.FogExp2(horizon, 0.00165);

  // Keep the fill lower than the direct sun so real overhangs still read as shade.
  // Baked indirect light is supplied by the asset; the optional contact pass
  // is not a substitute for bounce lighting.
  const hemi = new THREE.HemisphereLight('#d7e7fc', '#b3a48d', levels.fill * (0.35 + 0.65 * daylight));
  const sun = new THREE.DirectionalLight('#ffebce', levels.sun * daylight);
  sun.position.copy(toSun).multiplyScalar(250);
  sun.castShadow = daylight > 0;
  sun.shadow.mapSize.setScalar(1536);
  sun.shadow.normalBias = 0.036;
  sun.shadow.bias = -0.00017;
  sun.shadow.radius = 1.5;
  sun.shadow.camera.near = 0.15;
  sun.shadow.camera.far = 260;
  const csm = new CSMShadowNode(sun, {
    cascades: 3, maxFar: 160, mode: 'custom', lightMargin: 75,
    customSplitsCallback: (_n, _near, _far, splits) => {
      for (const distance of [13, 46, 160]) splits.push(distance / 160);
    },
  });
  csm.fade = true;
  sun.shadow.shadowNode = csm;
  scene.add(hemi, sun, sun.target);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = levels.exposure;
  // One world-aligned, cached shadow map for the high camera. The walking CSM
  // deliberately stops at 160 m and cannot cover a kilometre-wide view.
  let surveySun: THREE.DirectionalLight | undefined;
  const setOverview = (center: THREE.Vector3, radius: number, dirty: boolean) => {
    if (!surveySun) {
      surveySun = new THREE.DirectionalLight(sun.color, sun.intensity);
      surveySun.castShadow = sun.castShadow;
      surveySun.position.copy(center).addScaledVector(toSun,radius*2);
      surveySun.target.position.copy(center);
      const shadow=surveySun.shadow, extent=radius*1.2;
      shadow.camera.left=-extent; shadow.camera.right=extent;
      shadow.camera.top=extent; shadow.camera.bottom=-extent;
      shadow.camera.near=0.5; shadow.camera.far=radius*4;
      shadow.camera.updateProjectionMatrix();
      shadow.mapSize.setScalar(2048);
      shadow.bias=-0.00015;
      shadow.normalBias=0.12;
      shadow.autoUpdate=false;
      if (surveySun.castShadow) shadow.needsUpdate=true;
      scene.add(surveySun,surveySun.target);
    }
    sun.visible=false;
    surveySun.visible=true;
    if (dirty && surveySun.castShadow) surveySun.shadow.needsUpdate=true;
  };
  const leaveOverview = () => {
    if(surveySun) surveySun.visible=false;
    sun.visible=true;
  };
  let shadowProjection: number[] = [];
  const syncShadowCamera = (camera: THREE.Camera) => {
    // The node connects itself on the first render. Refitting afterward
    // keeps both the perspective and orthographic frustums in the same rig.
    if (!csm.camera) return;
    const current = camera.projectionMatrix.elements;
    if (csm.camera === camera && shadowProjection.length === current.length &&
      shadowProjection.every((n,i) => n === current[i])) return;
    csm.camera = camera;
    shadowProjection = [...current];
    csm.updateFrustums();
  };
  return { syncShadowCamera, setOverview, leaveOverview, profile, irradiance: { fill: hemi.intensity, sun: sun.intensity }, exposure: levels.exposure, instant: options.moment.toISOString(), lightSource: sunPosition, cascadesM: [13, 46, 160],
    shadowEdgePx: 1536, fogDensity: scene.fog.density, toneMapping: 'ACES Filmic' };
}
