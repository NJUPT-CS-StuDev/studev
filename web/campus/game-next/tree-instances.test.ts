import {expect,it} from 'vitest';
import {decodeTreeInstances,readTreePalette} from './tree-instances';
it('retains pack E/N/U and dimensions, including low vegetation',()=>{
  expect(decodeTreeInstances({species:['camphor','willow'],rows:[[8,-70,-14,1,2,1]]})).toEqual([
    {position_enu:[8,-70,-14],height_m:1,crown_m:2,species:'willow'},
  ]);
});
it('rejects malformed compact instances',()=>{
  for(const bad of [{species:['unknown'],rows:[]},{species:['camphor','camphor'],rows:[]},
   {species:['camphor'],rows:[[8,-70,-14,5,3,1]]},{species:['camphor'],rows:[[8,-70,-14,0,3,0]]}])
    expect(()=>decodeTreeInstances(bad)).toThrow();
  expect(()=>readTreePalette({bark:{base_color:'#555555',roughness:2}})).toThrow();
});
