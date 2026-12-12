// Use the appearance lane's renderer-only source at the pinned checkout.
// Serialize its finished instances and vector mural; do not import its JS in production.
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const [source, input, output] = process.argv.slice(2);
if (!source || !input || !output) throw Error('Usage: export-lighting-actors <map> <context-json> <output>');
const location = resolve(source, 'world-three/runtime');
const work = await mkdtemp(join(tmpdir(), 'world-appearance-'));
try {
  const bundled = await build({
    stdin:{ resolveDir:location, contents:`
      import * as THREE from 'three/webgpu';
      import { plantForecourt } from './forecourt.js';
      import { paintRisers } from './riser-paint.js';
      globalThis.exportLightingActors = (ctx, pose) => {
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
        camera.position.fromArray(pose); camera.far = 235;
        const planting = plantForecourt(scene, camera, ctx.trees);
        const packed = array => {
          const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
          let bin = '';
          for (let i=0; i<bytes.length; i+=8192) bin += String.fromCharCode(...bytes.subarray(i,i+8192));
          return btoa(bin);
        };
        const textures = [], atlasIds = new Map();
        const textureId = tex => {
          if (!tex) return null;
          if (!atlasIds.has(tex)) {
            atlasIds.set(tex,textures.length);
            textures.push({width:tex.image.width,height:tex.image.height,rgba:packed(tex.image.data)});
          }
          return atlasIds.get(tex);
        };
        const batches = scene.children.map(({ geometry, material, instanceMatrix, count, name }) => ({
          attributes:Object.fromEntries(Object.entries(geometry.attributes).map(([key, value]) => [
            key, {itemSize:value.itemSize, array:packed(Float32Array.from(value.array))},
          ])),
          indices:packed(Uint32Array.from(geometry.index.array)), count, name,
          transforms:packed(instanceMatrix.array),
          material:{ color:'#'+material.color.getHexString(),roughness:material.roughness,
            side:material.side,alphaTest:material.alphaTest },
          texture:textureId(material.map),
        }));
        const paint = ctx.riser_paint;
        let risers = null;
        if (paint) {
          const group = ctx.groups.find(g => g.id === paint.material_id), geom = new THREE.BufferGeometry();
          geom.setAttribute('position',new THREE.Float32BufferAttribute(ctx.positions_enu,3));
          const result = paintRisers(geom, group, new THREE.MeshStandardMaterial({color:group.color}), paint);
          risers = { group:group.id, tris:paint.triangles, rows:paint.rows,
            png:result[1].map.image.toDataURL('image/png').split(',')[1] };
        }
        return { schema:'world-three-exterior-light/v1', planting, batches, textures, risers };
      };
    `}, format:'iife', bundle:true, write:false,
  });
  const script = join(work, 'actors.js');
  await writeFile(script, bundled.outputFiles[0].text);
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN, headless:true});
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path:script });
    const ctx = JSON.parse(await readFile(input, 'utf8'));
    const value = await page.evaluate(([geometry, eye]) => globalThis.exportLightingActors(geometry, eye), [ctx, ctx.plant_camera]);
    await writeFile(output, JSON.stringify(value) + '\n');
  } finally { await browser.close(); }
} finally { await rm(work,{recursive:true,force:true}); }
