import { describe, expect, it } from 'vitest';
import { launchMode } from './launch-mode';
const world='a'.repeat(64);
describe('launch settings for the pinned world', () => {
  it.each([[true,false],[false,true],[true,true],[false,false]])('copies creative=%s damage=%s independently',(creative,damage)=>{
    expect(launchMode(JSON.stringify({world,creative_mode:creative,enable_damage:damage}),world)).toEqual({creative,damage});
  });
  it.each([undefined,'null','{}',JSON.stringify({world,creative_mode:'false',enable_damage:true}),JSON.stringify({world:'b'.repeat(64),creative_mode:true,enable_damage:false})])('refuses a stale or malformed binding',raw=>expect(()=>launchMode(raw,world)).toThrow());
});
