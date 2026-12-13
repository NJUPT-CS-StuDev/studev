// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from hicancan / njupt-map world-three/runtime/forecourt.js,
// 06318324703acb45f81c322f17a3e581c7606dbe. Original procedural leaf
// sprays; no observation images. Distant crowns use fewer branch fans.
import * as THREE from 'three/webgpu';
import { normalViewGeometry } from 'three/tsl';

// Baked values from the bark and foliage entries of the same source commit.
const bark={base_color:'#5A4A3C',roughness:.9};
const foliage={base_color:'#4C6B34',roughness:.8};

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const polar = (a, r, y = 0) => v(r * Math.cos(a), y, r * Math.sin(a));
const random = seed => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

// Original four-spray atlas. Draw leaf outlines, not external images. The
// background is white with zero coverage to avoid dark halos in mip levels.
function sprays() {
  const cell = 96, width = cell * 2;
  const rgba = new Uint8Array(width * width * 4).fill(255);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 0;
  const rnd = random(18547);
  for (let tile = 0; tile < 4; tile++) {
    function leaf(x, y, angle, length, radius, tone) {
      const c = Math.cos(angle), s = Math.sin(angle);
      const extent = Math.ceil((length + radius) * cell);
      const cx = Math.round(x * cell), cy = Math.round(y * cell);
      for (let j = Math.max(2, cy-extent); j <= Math.min(cell-3, cy+extent); j++) {
        for (let i = Math.max(2, cx-extent); i <= Math.min(cell-3, cx+extent); i++) {
          const a = (i+.5)/cell - x, b = (j+.5)/cell - y;
          const t = (a*c + b*s)/length;
          const u = (b*c - a*s)/radius;
          if (t < 0 || t > 1 || Math.abs(u) > 4*t*(1-t)*(1.2-.5*t)) continue;
          const idx = 4*((j + (tile >> 1) * cell)*width + (i + (tile & 1) * cell));
          const value = Math.min(255, tone * (u > 0 ? 1 : .78));
          rgba.set([value, value, .86*value, 255], idx);
        }
      }
    }
    // Separated fine shoots. Keep some gaps in every spray: running one
    // large blade down the middle reads as a fan palm from the oblique view.
    for (let k = -3; k <= 3; k++) {
      const a = Math.PI/2 + k*.345 + (rnd()-.5)*.17;
      const len = .76 - Math.abs(k)*.106 + .08*rnd();
      leaf(.5, .055, a, len, .008, 100);
      for (let j = 1; j <= 9; j++) {
        const q = len*(j*.089 + .047);
        const x = .5 + Math.cos(a)*q, y = .055 + Math.sin(a)*q;
        for (const side of [-1, 1]) {
          const b = a + side * (.52+1.02*rnd());
          const stem = .08 + .139*rnd();
          leaf(x,y,b,stem,.005, 131);
          for (let i=0; i<3; i++) {
            const r = stem*(.35+i*.216);
            const u = x + Math.cos(b)*r, v = y + Math.sin(b)*r;
            const pitch = b + (i%2 ? side : -side)*(.35 + .81*rnd());
            leaf(u,v,pitch,.062+.068*rnd(),.017+.019*rnd(),141+114*rnd());
          }
        }
      }
      leaf(.5 + Math.cos(a)*len*.95, .055 + Math.sin(a)*len*.95, a, .118, .029, 225);
    }
  }
  const atlas = new THREE.DataTexture(rgba, width, width);
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = atlas.needsUpdate = true;
  return atlas;
}

function specimen(close, shape = "round") {
  const verge=false;
  const rnd = random(7644);
  const wood = { xyz: [], rgb: [], indices: [] };
  const green = { xyz: [], rgb: [], uv: [], normals: [], indices: [] };
  function stem(start, end, r0, r1, sides) {
    const dir = end.clone().sub(start).normalize();
    const u = v(1,0,0).cross(dir).normalize(), w = dir.clone().cross(u);
    const first = wood.xyz.length / 3;
    for (let i=0; i<sides; i++) {
      const angle = i*2*Math.PI/sides;
      const side = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(w, Math.sin(angle));
      wood.xyz.push(...start.clone().addScaledVector(side, r0).toArray(),
                    ...end.clone().addScaledVector(side, r1).toArray());
      const t = .76 + .28*rnd();
      // Whitewashed foot on the observed street trunks. Keep the bark
      // material shared; reflectance above 1 offsets its dark base colour.
      if (verge && start.y < 0) wood.rgb.push(5*t,6*t,7*t,5*t,6*t,7*t);
      else wood.rgb.push(t,t,t,t,t,t);
      const a = first+i*2, b = first+((i+1)%sides)*2;
      wood.indices.push(a,b,b+1, a,b+1,a+1);
    }
  }
  function blade(root, yaw, pitch, size, tint) {
    const x = polar(yaw-Math.PI/2, .5*size, (rnd()-.5)*size*.6);
    const y = polar(yaw, size*Math.cos(pitch), size*Math.sin(pitch));
    const top = root.clone().add(y);
    const first = green.xyz.length/3;
    const col = Math.floor(rnd()*2)*.5, row = Math.floor(rnd()*2)*.5;
    const warmth = .92+.24*rnd();
    for (const corner of [root.clone().sub(x), root.clone().add(x),
                          top.clone().add(x), top.clone().sub(x)]) {
      green.xyz.push(...corner.toArray());
      // Shaded soft volume around the twig, rather than perfectly planar
      // lighting on a cut-out. It is a two-sided spray of many tilted leaves.
      const probe = corner.clone().sub(root).addScaledVector(v(root.x,.17,root.z),.49);
      probe.y += .175 + (corner.y-.65)*.42;
      green.normals.push(...probe.normalize().toArray());
      green.rgb.push(tint*warmth,tint,tint*1.08);
    }
    green.uv.push(col,row, col+.5,row, col+.5,row+.5, col,row+.5);
    green.indices.push(first,first+1,first+2,first,first+2,first+3);
  }
  const fork = v(.009,verge ? .346 : .282,-.017);
  const elbow = v(-.014,.14,.007);
  stem(v(0,-.006,0),elbow,.033,.023,8);
  stem(elbow,fork,.024,.019,8);
  // A few distinct rising limbs, each with its own subordinate branch fans.
  // Keep individual gaps in the silhouette and a clear bole under the canopy.
  const limbs = close ? 15 : 7;
  for (let i=0; i<limbs; i++) {
    const a = 2.39996*i + .41*rnd(), level = i/(limbs-1);
    const h = (verge ? .51+.34*level : .48+.302*level)+.041*rnd();
    const reach = (verge ? .35 + .06*Math.sin(level*Math.PI) - .21*level**3
                         : .318 + .072*Math.sin(level*Math.PI) - .106*level**3)*(.86+.19*rnd());
    const knee = polar(a-.22, reach*.35, (verge ? .394 : .354)+.21*level);
    const end = polar(a, reach*.83, h-.048);
    stem(fork,knee,.014,.009,5);
    stem(knee,end,.009,.004,4);
    for (let j=0; j<(close ? 6 : 3); j++) {
      const angle = a+(j-2.5)*.37+.17*rnd();
      const twig = polar(angle, reach*(.72+.33*rnd()), h-.067+.128*rnd());
      if (close) stem(end,twig,.004,.0012,3);
      const blades = close ? 5 : 2;
      for (let k=0; k<blades; k++) {
        const dir = angle + k*2.39996;
        const base = twig.clone().add(polar(dir,.036*rnd(),.049*(rnd()-.5)));
        const pitch = -.44 + 1.37*rnd();
        blade(base,dir,pitch,(verge ? .157 : close ? .182 : .238)*(.75+.40*rnd()),
              (verge ? .69+.37*level : 1.54 + .75*level) * (.82 + .47*rnd()));
      }
    }
  }
  // One normalized crown model, scaled at the instance. Preserve the supplied
  // diameter and height, and never shift the origin to the crown centroid.
  if (verge) {
    // The mature street trees have a soft cap, not a spiky tip or a flat cut.
    for (let i=1; i<green.xyz.length; i+=3) {
      if (green.xyz[i] > .78) green.xyz[i] = .78 + .21*Math.tanh((green.xyz[i]-.78)/.21);
    }
  }
  // These are shape variants of the original geometry, not new tree
  // positions or species assignments. Registered height/diameter are applied
  // after normalization. Keep the default forecourt geometry byte-stable.
  if (shape !== "round") {
    function outline(array, blades) {
      for (let i=0; i<array.length; i+=3) {
        const h = array[i+1], reach = Math.hypot(array[i], array[i+2]);
        if (shape === "ginkgo") {
          const taper = 1.06-.37*Math.max(0, (h-.48)/.4);
          array[i] *= taper;
          array[i+2] *= taper;
        } else if (shape === "willow" && blades) {
          const drape = Math.min(.29, reach*.70)*Math.max(0, (1-h)*2);
          array[i+1] -= drape;
        }
      }
    }
    outline(wood.xyz, false);
    outline(green.xyz, true);
  }
  let radius = 0, top = 0;
  for (let i=0; i<green.xyz.length; i+=3) {
    radius = Math.max(radius, Math.hypot(green.xyz[i], green.xyz[i+2]));
    top = Math.max(top, green.xyz[i+1]);
  }
  function geometry(data) {
    const xyz = new Float32Array(data.xyz);
    for (let i=0; i<xyz.length; i+=3) {
      xyz[i] *= .5/radius;
      xyz[i+1] /= top;
      xyz[i+2] *= .5/radius;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(xyz,3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(data.rgb,3));
    if (data.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv,2));
    geo.setIndex(data.indices);
    if (data.normals) geo.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals,3));
    else geo.computeVertexNormals();
    return geo;
  }
  return [geometry(wood),geometry(green)];
}


export function createCampusTrees(palette={bark,foliage}) {
  const geometry=new Map(), seen=new Set();
  const wood=new THREE.MeshStandardMaterial({color:palette.bark.base_color,roughness:palette.bark.roughness,vertexColors:true});
  const leaves=new THREE.MeshStandardNodeMaterial({color:palette.foliage.base_color,roughness:palette.foliage.roughness,
    vertexColors:true,side:THREE.DoubleSide,map:sprays(),alphaTest:.39});
  leaves.normalNode=normalViewGeometry;
  return function attach(group,treeRows,eye) {
  const cohorts=new Map(), initial=seen.size;
  for(const row of treeRows) {
    const {position_enu:p, height_m:h, crown_m:w, species, source_id:id}=row ?? {};
    if(!Array.isArray(p) || p.length!==3 || ![...p,h,w].every(Number.isFinite) ||
       h<=0 || w<=0 || !['camphor','ginkgo','willow','broadleaf'].includes(species))
      continue;
    const [x,n,y]=p, z=-n;
    // Some generated placement rows have an empty source id; deduplicate by seat.
    const rowKey=x+','+z;
    if(seen.has(rowKey)) continue;
    seen.add(rowKey);
    const near=Math.hypot(x-eye[0],z-eye[2])<=72;
    const shape=species==='ginkgo'||species==='willow'?species:'round';
    const geomKey=(near?'near':'far')+':'+shape;
    const key=geomKey+':'+Math.floor(x/96)+','+Math.floor(z/96);
    if(!cohorts.has(key)) cohorts.set(key,{geomKey,shape,near,rows:[]});
    cohorts.get(key).rows.push({x,y,z,h,w,id});
  }
  for(const {geomKey,shape,near,rows} of cohorts.values()){
    if(!geometry.has(geomKey)) geometry.set(geomKey,specimen(near,shape));
    for(const [part,geo] of geometry.get(geomKey).entries()){
      const mesh=new THREE.InstancedMesh(geo,part ? leaves : wood,rows.length);
      mesh.name='campus-tree-'+geomKey;
      mesh.castShadow=near;
      mesh.receiveShadow=true;
      rows.forEach(({x,y,z,h,w},i)=>{
        const matrix=new THREE.Matrix4().makeRotationY(x*1.65+z*.87);
        matrix.scale(v(w,h,w)).setPosition(x,y,z);
        mesh.setMatrixAt(i,matrix);
      });
      group.add(mesh);
    }
  }
  return {trees:seen.size-initial,batches:cohorts.size*2};
  };
}
