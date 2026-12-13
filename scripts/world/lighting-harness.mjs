// Add the lighting A/B to a disposable checkout of the pinned P14 harness.
import assert from 'node:assert/strict';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const [checkout, stage] = process.argv.slice(2);
if (!checkout || !stage) throw new Error('Usage: lighting-harness.mjs <scratch-P14-checkout> <prepared-static-dir>');
const runtime = resolve(checkout, 'world-three/runtime');
const main = resolve(runtime, 'main.js');
const cam = resolve(checkout, 'world-three/tools/capture.py');
function patchOnce(text, old, next) {
  assert.equal(text.split(old).length, 2, 'The pinned harness unexpectedly changed.');
  return text.replace(old, next);
}
let code = "import { configureDaylight } from './lighting.ts';\nimport { createContactPass } from './post.ts';\n" + await readFile(main, 'utf8');
code = patchOnce(code, '  configureLight(scene, camera, { ...manifest.light, ...pose.light });', `  const look = params.get('look') || 'daylight';
  if (!['baseline', 'daylight', 'contrast', 'balanced'].includes(look)) throw new Error('Unknown diagnostic look');
  report.look = look;
  const reference = pose.light?.referenceSun;
  const diagnosticClock = new Date('2026-09-15T15:15:00+08:00');
  // A reproducible diagnostic instant is not evidence of the photo's exposure.
  report.captureLight = look === 'baseline' ? {mode:'baseline-authored', alignment:'unverified'} :
    reference?.kind === 'capture-time' ? {mode:'capture-time', capturedAt:reference.capturedAt} :
    reference?.kind === 'shadow-estimate' ? {mode:'shadow-estimate', evidence:reference.evidence,
      azimuthDeg:reference.azimuthDeg, altitudeDeg:reference.altitudeDeg} :
    {mode:'diagnostic-fixed', alignment:'unverified', simulatedAt:diagnosticClock.toISOString()};
  if (look === 'baseline') configureLight(scene, camera, { ...manifest.light, ...pose.light });
  else report.daylight = configureDaylight(scene, renderer, {
    moment: diagnosticClock,
    reference,
    latitude: 32.1136, longitude: 118.9283,
    profile: look,
    levels: Object.fromEntries(['fill', 'sun', 'exposure'].flatMap(key =>
      params.get(key) ? [[key, Number(params.get(key))]] : [])),
  });`);
code = patchOnce(code, '  if (ground) report.context = addContext(scene, ground, camera);', `  if (ground) report.context = addContext(scene, ground, camera);
  if (look !== 'baseline') {
    // The frozen ground finish layers are coplanar; don't cast on one another.
    const groundFinish = new Set(['asphalt', 'granite-grey', 'grass', 'paving-grey']);
    scene.traverse(node => { if (groundFinish.has(node.name)) node.castShadow = false; });
  }`);
code = patchOnce(code, '  renderer.info.reset();\n  renderer.render(scene, camera);', `  // CSM creates the cascade lights on first material setup.
  const bakedOcclusion = params.get('baked') === 'on' ||
    report.bake === 'ao' || (report.bake === 'on' && report.models.some(model => model.receivers > 0));
  const contact = ['contrast', 'balanced'].includes(look) && params.get('ao') !== 'off' && !bakedOcclusion
    ? createContactPass(renderer, scene, camera) : undefined;
  report.runtimeAo = Boolean(contact);
  const draw = () => contact ? contact.render() : renderer.render(scene, camera);
  draw();
  await nextFrame();
  draw();
  await nextFrame();
  renderer.info.reset();
  draw();`);
// The newer bake harness redraws after the measured submission. Routing only
// the measured draw through the composer left the captured canvas uncomposited.
const lastDraw = '  renderer.render(scene, camera);\n  message.hidden = true;';
if (code.includes(lastDraw)) code = patchOnce(code, lastDraw, '  draw();\n  message.hidden = true;');
assert.equal(code.split('renderer.render(scene, camera);').length, 2,
  'A raw render would overwrite the post-processed evidence');
const cameraSource = await readFile(cam, 'utf8');
const oldTail = cameraSource.includes('"bake": bake}))') ? '"bake": bake}))' : '"backend": backend}))';
const capture = patchOnce(cameraSource, oldTail, oldTail.slice(0, -3) + ', "look": os.getenv("WORLD_LIGHT_LOOK", "daylight"), "ao": os.getenv("WORLD_LIGHT_AO", "on"), "baked": os.getenv("WORLD_LIGHT_BAKED", "off"), **{key: os.environ["WORLD_LIGHT_" + key.upper()] for key in ("fill", "sun", "exposure") if "WORLD_LIGHT_" + key.upper() in os.environ}}))');

for (const file of ['lighting.ts','sun.ts','solar-reference.ts','white-balance.ts','post.ts']) {
  await copyFile(new URL('../../src/campus/game-next/' + file, import.meta.url), resolve(runtime, file));
}
await writeFile(main, code);
await writeFile(cam, capture);
execFileSync(process.execPath, [resolve(runtime, 'build.mjs'), resolve(stage)], { stdio: 'inherit' });
