import { expect, test } from 'vitest';
import { lightCheckOptions } from './light-check';

const options = (query: string, dev = true) => lightCheckOptions(dev, new URLSearchParams(query));
test('production and ordinary preview keep default lighting and moving camera', () => {
  const normal = { active:false, fixed:false, moving:false, shadows:true, contactAo:true };
  expect(options('')).toEqual(normal);
  expect(options('light-check=walk&shadow-check=off&ao-check=off', false)).toEqual(normal);
  expect(options('ao-check=off')).toEqual(normal);
});
test('fixed screenshot mode keeps the immutable pose and independent flags', () => {
  expect(options('shadow-check=off')).toEqual({ active:true, fixed:true, moving:false, shadows:false, contactAo:true });
  expect(options('shadow-check=on&ao-check=off').contactAo).toBe(false);
});
test('moving fixture can vary CSM and GTAO without freezing the camera', () => {
  expect(options('light-check=walk&shadow-check=off&ao-check=on'))
    .toEqual({ active:true, fixed:false, moving:true, shadows:false, contactAo:true });
  expect(options('light-check=walk&ao-check=off'))
    .toEqual({ active:true, fixed:false, moving:true, shadows:true, contactAo:false });
});
