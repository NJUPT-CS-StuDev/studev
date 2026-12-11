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
    const index={places:{'仙林/南门':[2,3,4],'坏点':[2,Infinity,4]}};
    expect(resolvePlace(index,'仙林/南门')).toEqual([2,3,4]);
    expect(resolvePlace(index,'南门')).toBeNull(); expect(resolvePlace(index,'toString')).toBeNull();
    expect(()=>resolvePlace(index,'坏点')).toThrow();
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
