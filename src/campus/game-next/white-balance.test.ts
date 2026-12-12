import { expect, test } from 'vitest';
import { neutralLightLevel } from './white-balance';
test('neutral white balance preserves each light’s linear luminance', () => {
  const luma=neutralLightLevel(1,.62,.31);
  expect(neutralLightLevel(luma,luma,luma)).toBeCloseTo(luma,12);
  expect(neutralLightLevel(1,1,1)).toBeCloseTo(1,12);
});
