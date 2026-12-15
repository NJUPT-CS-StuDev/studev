import { expect, it } from 'vitest';
import { chunkStream, PreviewIntegrityError, type Block } from './chunk-stream';

const box = (file: string, x: number): Block => ({ file, sha256:'x', bounds:[x,-1,x+1,1] });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

it('prioritizes near blocks, limits downloads and shares completed chunks across camera changes', async () => {
  const requests: string[] = [], attached: string[] = [];
  const finish = new Map<string, () => void>();
  const loader = chunkStream([box('far',40), box('near',5), box('spawn',0)],
    ref => new Promise<string>(resolve => { requests.push(ref.file); finish.set(ref.file, () => resolve(ref.file)); }),
    key => attached.push(key));
  loader.tick(0,0,12,0);
  expect(requests).toEqual(['spawn','near']);
  finish.get('spawn')?.();
  await flush();
  loader.tick(0,0,12,1);
  expect(attached).toEqual(['spawn']);
  loader.tick(0,0,60,2);
  expect(requests).toEqual(['spawn','near','far']);
  finish.get('near')?.();
  finish.get('far')?.();
  await flush();
  loader.tick(0,0,60,3);
  expect(attached).toEqual(['spawn','near']);
  loader.tick(0,0,12,4);
  loader.tick(0,0,60,5);
  expect(attached).toEqual(['spawn','near','far']);
  expect(requests).toEqual(['spawn','near','far']);
});

it('rejects a different generation immediately without retrying or attaching it', async () => {
  let calls=0;
  const attach = () => { throw new Error('unexpected mixed generation'); };
  const stream=chunkStream([box('changed',0)], async () => {
    calls++; throw new PreviewIntegrityError('different hash');
  },attach);
  expect(stream.tick(0,0,12,0).terminal).toBe(false);
  await flush();
  expect(stream.tick(0,0,12,2000)).toEqual({loaded:0,pending:0,failed:1,terminal:true});
  expect(stream.tick(0,0,12,3000).terminal).toBe(true);
  expect(calls).toBe(1);
});

it('preserves retry behavior for transient failures and offers refresh after exhaustion', async () => {
  let calls=0;
  const recovery=chunkStream([box('retry',0)], async () => {
    if (++calls===1) throw new Error('temporary');
    return 'same generation';
  },key => expect(key).toBe('same generation'));
  recovery.tick(0,0,12,0); await flush();
  expect(recovery.tick(0,0,12,1500).terminal).toBe(false);
  await flush();
  expect(recovery.tick(0,0,12,2500)).toEqual({loaded:1,pending:0,failed:0,terminal:false});
  const never=chunkStream([box('missing',0)], async () => { throw new Error('missing'); },() => {});
  for(const t of [0,1500,3000]) {
    expect(never.tick(0,0,12,t).terminal).toBe(false);
    await flush();
  }
  expect(never.tick(0,0,12,5000)).toEqual({loaded:0,pending:0,failed:1,terminal:true});
});

it('keeps the same exact distance ordering across grid boundaries and ignores far campus blocks', async () => {
  const blocks: Block[] = Array.from({length:260},(_,i)=>box('remote-'+i,320+i*64));
  blocks.push({...box('west',-65),bounds:[-65,-1,-64,1]},
    {...box('wide',64),bounds:[64,-2050,80,2050]},
    {...box('diagonal',64),bounds:[64,25,68,28]},box('closer',63));
  const wanted: string[]=[];
  const stream=chunkStream(blocks,async ref=>{wanted.push(ref.file);return ref.file;},()=>{});
  stream.tick(61,0,5,0);
  expect(wanted).toEqual(['closer','wide']);
  await flush();
  stream.tick(-60,0,5,1);
  await flush();
  stream.tick(-60,0,5,2);
  expect(wanted).toContain('west');
  expect(wanted.some(f=>f.startsWith('remote-') || f==='diagonal')).toBe(false);
});

it('requests far coarse terrain and skeleton only in overview, not far detail',async()=>{
  const requests:string[]=[];
  const stream=chunkStream([box('near-model',1),{...box('terrain',110),kind:'terrain'},
    {...box('skeleton',140),kind:'skeleton'},box('far-model',150)],
    async ref=>{requests.push(ref.file);return ref.file;},()=>{});
  stream.tick(0,0,52,0); await flush();
  expect(requests).toEqual(['near-model']);
  stream.tick(0,0,52,1,true); await flush();
  stream.tick(0,0,52,2,true); await flush();
  expect(requests).toEqual(['near-model','terrain','skeleton']);
});

it('never loads the flat atlas and reuses resident meshes in both cameras',async()=>{
  const requests:string[]=[];
  const stream=chunkStream([{...box('atlas',0),kind:'overview'},{...box('near',1),kind:'terrain'},
    {...box('far-skeleton',140),kind:'skeleton'}],async ref=>{requests.push(ref.file);return ref.file;},()=>{});
  stream.tick(0,0,52,0); await flush();
  expect(requests).toEqual(['near']);
  stream.tick(0,0,52,1,true); await flush();
  stream.tick(0,0,52,2,true); await flush();
  expect(requests).toEqual(['near','far-skeleton']);
  stream.tick(0,0,52,3); await flush();
  expect(requests).toEqual(['near','far-skeleton']);
});

it('queues authored models from behind and distant visible ground, not invisible ordinary blocks',async()=>{
  const requests:string[]=[];
  const stream=chunkStream([{...box('local-support',1),kind:'terrain'},{...box('authored',650),kind:'authored'},
    {...box('in-sight',580),kind:'terrain'},box('hidden',600)],
    async ref=>{requests.push(ref.file);return ref.file;},()=>{});
  const visible=(bounds:readonly number[])=>bounds[0]===580;
  stream.tick(0,0,52,0,false,visible); await flush();
  expect(requests).toEqual(['local-support','authored']);
  stream.tick(0,0,52,1,false,visible); await flush();
  expect(requests).toEqual(['local-support','authored','in-sight']);
});

it('admits visual tree tiles in survey or visible walking view', async()=>{
  const calls:string[]=[];
  const stream=chunkStream([{...box('tree',2),kind:'trees'},{...box('terrain',5),kind:'terrain'}],
    async ref=>{calls.push(ref.file); return ref.file;},()=>{});
  stream.tick(0,0,52,0,false,()=>false); await flush();
  stream.tick(0,0,52,1,true,()=>true); await flush();
  expect(calls).toEqual(['terrain','tree']);
  stream.tick(0,0,52,2,false,()=>true); await flush();
  expect(calls).toEqual(['terrain','tree']);
});

it('preempts both delayed survey downloads for nearby walking and ignores their stale completions', async()=>{
  const calls:{file:string;signal:AbortSignal;resolve:(value:string)=>void}[]=[];
  const attached:string[]=[];
  const stream=chunkStream([
    {...box('survey-a',0),kind:'terrain'},
    {...box('survey-b',2),kind:'terrain'},
    {...box('walk-support',100),kind:'terrain'},
    {...box('walk-near',102),kind:'skeleton'},
  ],(ref,signal)=>new Promise<string>(resolve=>calls.push({file:ref.file,signal,resolve})),value=>attached.push(value));
  stream.tick(0,0,8,0,true);
  expect(calls.map(c=>c.file)).toEqual(['survey-a','survey-b']);
  const after=stream.tick(100,0,8,1,false);
  expect(after).toMatchObject({pending:2,failed:0});
  expect(calls.slice(0,2).map(c=>c.signal.aborted)).toEqual([true,true]);
  expect(calls.map(c=>c.file)).toEqual(['survey-a','survey-b','walk-support','walk-near']);
  calls[0]!.resolve('obsolete');
  calls[2]!.resolve('walk-support');
  await flush();
  stream.tick(100,0,8,2,false);
  expect(attached).toEqual(['walk-support']);
  stream.tick(0,0,8,3,true);
  expect(calls[4]?.file).toBe('survey-a');
  calls[1]!.resolve('obsolete-too');
  calls[4]!.resolve('fresh survey');
  await flush();
  stream.tick(0,0,8,4,true);
  expect(attached).toEqual(['walk-support','fresh survey']);
});

it('keeps a nearby survey download and does not evict completed geometry on return',async()=>{
  const requests:{file:string;signal:AbortSignal;resolve:(value:string)=>void}[]=[];
  const attached:string[]=[];
  const stream=chunkStream([
    {...box('already-resident',90),kind:'terrain'},
    {...box('same-near',100),kind:'terrain'},
  ],(ref,signal)=>new Promise<string>(resolve=>requests.push({file:ref.file,signal,resolve})),item=>attached.push(item));
  stream.tick(90,0,52,0,true);
  requests[0]!.resolve('resident');
  await flush();stream.tick(90,0,52,1,true);
  stream.tick(100,0,52,2,false);
  expect(requests[1]?.signal.aborted).toBe(false);
  requests[1]!.resolve('near');
  await flush();stream.tick(100,0,52,3,false);
  expect(attached).toEqual(['resident','near']);
  expect(requests).toHaveLength(2);
});
