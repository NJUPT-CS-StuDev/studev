import { expect, it } from 'vitest';
import { chunkStream, type Block } from './chunk-stream';
import { overviewFrame } from './cameras';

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

it('keeps the entire overhead viewport on source ground even beside an edge', () => {
  const ground = [-128,128,384,704] as const;
  for (const aspect of [0.5, 1.5, 2.4, 12]) {
    const { center,halfX,halfZ } = overviewFrame([383,0,129],aspect,ground);
    expect(center[0]+halfX).toBeLessThan(ground[2]);
    expect(center[0]-halfX).toBeGreaterThan(ground[0]);
    expect(center[2]-halfZ).toBeGreaterThan(ground[1]);
    expect(center[2]+halfZ).toBeLessThan(ground[3]);
  }
});
