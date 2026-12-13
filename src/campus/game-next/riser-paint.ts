// Original vector mural, viewed from the foot. The horizontal stone is not
// part of its UV chart: each row occupies exactly one vertical rise.
// Author recipe: njupt-map c9836e9, world-three/runtime/riser-paint.js.
import * as THREE from 'three/webgpu';

import { prepareRiserDraw, type RiserPaint } from './riser-layout';

function mural({sky, bands, ribbon, clouds, cloud, doves, dove}:RiserPaint) {
  const sheet = document.createElement('canvas');
  sheet.width = 1024;
  sheet.height = 384;
  const ctx = sheet.getContext('2d', {alpha: false});
  if(!ctx) throw new Error('Riser canvas unavailable');
  ctx.setTransform(sheet.width, 0, 0, -sheet.height, 0, sheet.height);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1, 1);
  // Each cubic control station is [height, left, right]. Overpaint from
  // the far edge inward so no blue sampling cracks form between bands.
  for (let i = 0; i < bands.length; i++) {
    const edge = ([h, a, b]: readonly [number,number,number]): [number,number] => [a + (b - a) * i / bands.length, h];
    const right = ([h, , b]: readonly [number,number,number]): [number,number] => [b, h];
    ctx.beginPath();
    ctx.moveTo(...edge(ribbon[0]!));
    for (let j = 1; j < ribbon.length; j += 3) {
      ctx.bezierCurveTo(...edge(ribbon[j]!), ...edge(ribbon[j+1]!), ...edge(ribbon[j+2]!));
    }
    ctx.lineTo(...right(ribbon.at(-1)!));
    for (let j = ribbon.length - 2; j >= 2; j -= 3) {
      ctx.bezierCurveTo(...right(ribbon[j]!), ...right(ribbon[j-1]!), ...right(ribbon[j-2]!));
    }
    ctx.fillStyle = bands[i]!;
    ctx.fill();
  }
  ctx.fillStyle = cloud;
  for (const [u, v, span] of clouds) {
    ctx.save();
    ctx.translate(u,v);
    ctx.scale(span, span);
    for (const [x, y, rx, ry] of [[0,0,.5,.061], [-.28,.041,.142,.091],
      [-.086,.079,.174,.124], [.102,.044,.128,.092], [.266,.022,.153,.059],
      [-.087,-.074,.244,.038]] as const) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // White dove silhouettes. Wing and forked tail are proportions, not decals.
  ctx.fillStyle = dove;
  for (const [u, v, span, angle] of doves) {
    ctx.save();
    ctx.translate(u,v);
    ctx.scale(span, span*1.9);
    ctx.rotate(angle*Math.PI/180);
    ctx.beginPath();
    ctx.moveTo(.54,.074);
    ctx.bezierCurveTo(.42,.083,.43,.219,.245,.13);
    ctx.lineTo(.145,.08);
    ctx.bezierCurveTo(-.13,.098,-.11,.31,-.417,.392);
    ctx.quadraticCurveTo(-.335,.141,-.146,.001);
    ctx.lineTo(-.473,.022);
    ctx.lineTo(-.369,-.065);
    ctx.lineTo(-.452,-.159);
    ctx.lineTo(-.107,-.101);
    ctx.bezierCurveTo(.077,-.18,.265,-.053,.351,.024);
    ctx.fill();
    ctx.restore();
  }
  const map = new THREE.CanvasTexture(sheet);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;
  return map;
}

export function paintRisers(geometry:THREE.BufferGeometry, group:{indices:number[];ground_triangles?:number},
  stone:THREE.MeshStandardMaterial,paint:RiserPaint) {
  const {indices,stoneIndexCount,uv}=prepareRiserDraw(paint,group.indices,group.ground_triangles,
    geometry.attributes.position!.count);
  // Only partition the GPU draw list. Rapier still receives the original indices.
  geometry.setIndex(indices);
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  geometry.addGroup(0,stoneIndexCount,0);
  geometry.addGroup(stoneIndexCount,indices.length-stoneIndexCount,1);
  const finish=stone.clone();
  finish.color.set(0xffffff);
  finish.map=mural(paint);
  return [stone,finish];
}
