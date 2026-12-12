import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { color, dot, mix, positionWorldDirection, smoothstep, vec3 } from 'three/tsl';
import { solarEus } from './sun';

type DaylightOptions = { moment: Date; latitude: number; longitude: number };
export function configureDaylight(scene: THREE.Scene, renderer: THREE.WebGPURenderer, options: DaylightOptions) {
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
  // The P14 lightmap, when supplied, will carry local indirect diffuse/occlusion;
  // no screen-space AO or duplicate baked sun in this pass.
  const hemi = new THREE.HemisphereLight('#d7e7fc', '#b3a48d', 0.36 + 0.24 * daylight);
  const sun = new THREE.DirectionalLight('#ffebce', 2.95 * daylight);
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
  renderer.toneMappingExposure = 1.12;
  return { instant: options.moment.toISOString(), lightSource: sunPosition, cascadesM: [13, 46, 160],
    shadowEdgePx: 1536, fogDensity: scene.fog.density, toneMapping: 'ACES Filmic' };
}
