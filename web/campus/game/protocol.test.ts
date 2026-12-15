import { describe, expect, it } from 'vitest';
import { parseRelease, parseState, playerLabel, resolvePlace } from './protocol';
describe('world host contract', () => {
  it('requires verified immutable digests instead of configurable executable URLs', () => {
    const release = {schema:1,engine:'a'.repeat(40),world:'b'.repeat(64),places:'c'.repeat(64),bridge:'d'.repeat(64)};
    expect(parseRelease(release)).toEqual(release);
    for (const bad of ['../path','https://external.test/engine.js','main']) expect(() => parseRelease({...release,engine:bad})).toThrow();
  });
  it('preserves Chinese nicknames and rejects injected setting lines', () => {
    expect(playerLabel(' 林\n叶 ', '访客')).toBe('林 叶'); expect(playerLabel('', '访客')).toBe('访客');
  });
  it('only teleports to finite authored anchors, never using a name match', () => {
    const world='d'.repeat(64);
    const index={format:'studev-world-arrivals/1',source:{worldSha256:world}, places:{'仙林/南门':[2,3,4],
      '坏点':[2,Infinity,4], '半格':[2,3.5,4]},unavailable:{'仅参考':'reference-only','界外':'outside-grid','墙内':'unsafe-support'}};
    expect(resolvePlace(index,'仙林/南门',world)).toEqual({position:[2,3,4]});
    for (const id of ['南门','toString','__proto__']) expect(resolvePlace(index,id,world)).toEqual({reason:'unknown-id'});
    for (const [id,reason] of Object.entries(index.unavailable)) expect(resolvePlace(index,id,world)).toEqual({reason});
    expect(()=>resolvePlace(index,'仙林/南门','e'.repeat(64))).toThrow();
    expect(()=>resolvePlace(index,'半格',world)).toThrow();
    expect(()=>resolvePlace({...index,format:'other'},'仙林/南门',world)).toThrow();
    expect(()=>resolvePlace(index,'坏点',world)).toThrow();
  });
  it('only reports a recognized failed arrival, never as a successful teleport', () => {
    for (const reason of ['unknown-id','outside-grid','reference-only','unsafe-support','blocked-arrival','arrival-unloaded']) {
      expect(parseState({type:'invalid-place',reason})).toEqual({type:'invalid-place',reason});
    }
    expect(parseState({type:'invalid-place'})).toBeNull();
    expect(parseState({type:'invalid-place',reason:'other'})).toBeNull();
  });
  it('distinguishes native startup from a submitted game scene', () => {
    expect(parseState({type:'first-frame'})).toEqual({type:'first-frame'});
    expect(parseState({type:'world-frame'})).toEqual({type:'world-frame'});
    expect(parseState({type:'player-ready'})).toEqual({type:'player-ready'});
  });
  it('does not relay arbitrary terminal or iframe commands into the UI', () => {
    expect(parseState({type:'position',phase:'move',position:[1,2,3]})).toEqual({type:'position',phase:'move',position:[1,2,3]});
    expect(parseState({type:'position',phase:'move',position:[1,-1e9,3]})).toBeNull();
    expect(parseState({type:'execute'})).toBeNull();
    expect(parseState({type:'progress',fraction:2})).toBeNull();
  });
});
