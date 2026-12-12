import * as THREE from 'three/webgpu';
import { normalViewGeometry } from 'three/tsl';

export type AuthoredLightActors = {
  schema: string;
  textures:{ width:number; height:number; rgba:string }[];
  batches: {
    attributes: Record<string, {itemSize:number; array:string}>;
    indices:string; count:number; name:string; transforms:string;
    material: { color:string; roughness:number; side:THREE.Side; alphaTest:number };
    texture:number | null;
  }[];
  risers: {group:string; tris:number[]; rows:number[][]; png:string} | null;
};

export async function stageLightActors(data?: AuthoredLightActors) {
  const root = new THREE.Group();
  if (!data) return {root, risers:null};
  if (data.schema !== 'world-three-exterior-light/v1') throw new Error('Invalid author light actors');
  const decode = (text:string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  const maps = data.textures.map(({ width,height,rgba }) => {
    const texels = decode(rgba);
    if (texels.length !== width*height*4) throw new Error('Invalid authored atlas');
    const map = new THREE.DataTexture(texels,width,height);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = map.needsUpdate = true;
    return map;
  });
  let total = 0;
  for (const batch of data.batches) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(batch.attributes)) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(decode(attr.array).buffer), attr.itemSize));
    }
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(decode(batch.indices).buffer),1));
    const material = new THREE.MeshStandardNodeMaterial({ ...batch.material, vertexColors:true });
    if (batch.texture !== null) {
      const map = maps[batch.texture];
      if (!map) throw new Error('Missing shared authored atlas');
      material.map = map;
      material.normalNode = normalViewGeometry;
    }
    const transforms = new Float32Array(decode(batch.transforms).buffer);
    if (transforms.length !== batch.count*16) throw new Error('Invalid actor transforms');
    const mesh = new THREE.InstancedMesh(geometry, material, batch.count);
    mesh.instanceMatrix.array.set(transforms);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.name = batch.name;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    total += batch.count;
  }
  root.userData.instances = total;
  if (!data.risers) return { root, risers:null };
  const bin = Uint8Array.from(atob(data.risers.png), c => c.charCodeAt(0));
  const pixels = await createImageBitmap(new Blob([bin],{type:'image/png'}),{imageOrientation:'flipY'});
  const texture = new THREE.Texture(pixels);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { root, risers:{ ...data.risers, texture } };
}
