export type TreeRow = {position_enu: readonly [number,number,number]; height_m:number; crown_m:number; species:string};
export type TreePalette = Record<'bark'|'foliage',{base_color:string;roughness:number}>;
const speciesNames=new Set(['camphor','ginkgo','willow','broadleaf']);

export function decodeTreeInstances(value:unknown):TreeRow[] {
  if (!value || typeof value!=='object') throw new Error('missing tree instances');
  const {species,rows}=value as Record<string,unknown>;
  if(!Array.isArray(species) || !species.length || species.some(name=>!speciesNames.has(name)) ||
     new Set(species).size!==species.length || !Array.isArray(rows))
    throw new Error('invalid tree instance dictionary');
  return rows.map(row=>{
    if(!Array.isArray(row)||row.length!==6||!row.every(Number.isFinite))
      throw new Error('invalid tree instance row');
    const [e,n,u,height,crown,kind]=row;
    if(height<=0||crown<=0||!Number.isInteger(kind)||!species[kind])
      throw new Error('invalid tree instance dimensions or species index');
    return {position_enu:[e,n,u],height_m:height,crown_m:crown,species:species[kind]};
  });
}

export function readTreePalette(value:unknown):TreePalette|undefined {
  if(value===undefined)return undefined;
  const input=value as TreePalette|null;
  for(const name of ['bark','foliage'] as const) {
    const row=input?.[name];
    if(!row||typeof row.base_color!=='string'||!/^#[0-9a-f]{6}$/i.test(row.base_color)||
       !Number.isFinite(row.roughness)||row.roughness<0||row.roughness>1)
      throw new Error('invalid tree palette');
  }
  return input!;
}
