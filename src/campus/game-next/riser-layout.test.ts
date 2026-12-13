import { describe, expect, it } from 'vitest';
import { prepareRiserDraw, readRiserPaint } from './riser-layout';

const mural={
  material_id:'stone', sky:'#112233',cloud:'#d0e4f0',dove:'#ffeecc',bands:['#ff0000'],
  clouds:[],doves:[],ribbon:[[0,0,1],[.3,0,1],[.7,0,1],[1,0,1]],
  rows:[[0,1,2,3],[2,3,4,5]], triangles:[2,3,4,5],
};
const source=[0,6,1, 7,6,0, 0,1,2, 2,1,3, 2,3,4, 4,3,5];
describe('author-bound riser paint',()=>{
  it('leaves support indices and winding alone and uses the entire mural height',()=>{
    const existing=Object.freeze(source.slice());
    const draw=prepareRiserDraw(readRiserPaint(mural)!,existing,1,8);
    expect(draw.indices).toEqual(source);
    expect(draw.stoneIndexCount).toBe(6);
    expect(Array.from(draw.uv.slice(0,12))).toEqual([0,0,1,0,0,.5,1,.5,0,1,1,1]);
    expect(existing).toEqual(source);
  });
  it('retains a later plain wall and only moves painted risers in the draw list',()=>{
    const existing=Object.freeze([...source,7,2,3]);
    const draw=prepareRiserDraw(readRiserPaint(mural)!,existing,1,8);
    expect(draw.indices.slice(0,draw.stoneIndexCount)).toEqual([...source.slice(0,6),7,2,3]);
    expect(draw.indices.slice(draw.stoneIndexCount)).toEqual(source.slice(6));
    expect(existing).toEqual([...source,7,2,3]);
  });
  it('rejects painted treads, mismatched rows, missing support range and conflicting bindings',()=>{
    expect(()=>prepareRiserDraw(readRiserPaint(mural)!,source,3,8)).toThrow(/range/);
    expect(()=>prepareRiserDraw(readRiserPaint(mural)!,source,undefined,8)).toThrow(/range/);
    expect(()=>prepareRiserDraw(readRiserPaint({...mural,rows:[[0,1,2,6],[2,3,4,5]]})!,source,1,8)).toThrow(/match/);
    expect(()=>readRiserPaint({...mural,triangles:[2,3,3,5]})).toThrow();
    expect(()=>prepareRiserDraw(readRiserPaint({...mural,rows:[[0,1,2,3],[4,5,2,3]]})!,source,1,8)).toThrow(/UV/);
    expect(readRiserPaint(undefined)).toBeUndefined();
  });
});
