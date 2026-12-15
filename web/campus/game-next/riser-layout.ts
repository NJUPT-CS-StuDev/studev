type Station=readonly [number,number,number];
type Dove=readonly [number,number,number,number];
export type RiserPaint = {
  material_id:string;
  rows:readonly (readonly [number,number,number,number])[];
  triangles:readonly number[];
  sky:string; cloud:string; dove:string; bands:readonly string[];
  clouds:readonly Station[]; doves:readonly Dove[]; ribbon:readonly Station[];
};

const rgb=(value:unknown):value is string=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
const coords=(x:unknown,n:number)=>Array.isArray(x) && x.length===n &&
  x.every(y=>typeof y==='number' && Number.isFinite(y));
export function readRiserPaint(raw:unknown):RiserPaint|undefined {
  if(raw===undefined) return;
  if(!raw || typeof raw!=='object') throw new Error('Invalid riser paint');
  const p=raw as Partial<RiserPaint>;
  if(typeof p.material_id!=='string' || !rgb(p.sky) || !rgb(p.cloud) || !rgb(p.dove) ||
      !Array.isArray(p.bands) || !p.bands.length || !p.bands.every(rgb) ||
      !Array.isArray(p.clouds) || !p.clouds.every(s=>coords(s,3) && s[2]>0) ||
      !Array.isArray(p.doves) || !p.doves.every(s=>coords(s,4) && s[2]>0) ||
      !Array.isArray(p.ribbon) || p.ribbon.length<4 || p.ribbon.length%3!==1 ||
        !p.ribbon.every(s=>coords(s,3)) ||
      !Array.isArray(p.rows) || !p.rows.length || !p.rows.every(r=>coords(r,4) &&
        new Set(r).size===4 && r.every(Number.isSafeInteger)) ||
      !Array.isArray(p.triangles) || p.triangles.length!==p.rows.length*2 ||
      !p.triangles.every(Number.isSafeInteger) || new Set(p.triangles).size!==p.triangles.length)
    throw new Error('Invalid riser paint');
  return p as RiserPaint;
}

/** Create an independent draw index and UV chart without mutating support indices. */
export function prepareRiserDraw(paint:RiserPaint, source:readonly number[], prefix:number|undefined, vertices:number) {
  const {rows,triangles}=paint, selected=new Set(triangles);
  if(prefix===undefined || !Number.isSafeInteger(prefix) || prefix<0 ||
      triangles.some(t=>t<prefix || t*3+2>=source.length)) throw new Error('Invalid riser triangle range');
  const uv=new Float32Array(vertices*2);
  const seen=new Map<number,string>();
  for(const [i,row] of rows.entries()){
    const pair=triangles.slice(i*2,i*2+2).flatMap(t=>source.slice(t*3,t*3+3));
    if(new Set(pair).size!==4 || !pair.every(v=>row.includes(v)))
      throw new Error('Riser row does not match its triangles');
    for(const [c,v] of row.entries()) {
      if(v<0 || v>=vertices) throw new Error('Invalid riser vertex');
      const u=c%2, y=(i+(c>>1))/rows.length, value=u+':'+y;
      if(seen.has(v) && seen.get(v)!==value) throw new Error('Ambiguous riser UV');
      seen.set(v,value);
      uv[v*2]=u; uv[v*2+1]=y;
    }
  }
  const indices:number[]=[], colored:number[]=[];
  for(let i=0;i<source.length;i+=3){
    const list=selected.has(i/3)?colored:indices;
    list.push(source[i]!,source[i+1]!,source[i+2]!);
  }
  const stoneIndexCount=indices.length;
  return {indices:indices.concat(colored),stoneIndexCount,uv};
}
