import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fileMd5, Md5 } from './md5';

const reference = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64');
const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 131 + (i >> 8)) & 255);

describe('md5', () => {
    it.each([0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 65_537])('matches the reference for %i bytes, whole or in pieces', length => {
        const data = bytes(length);
        expect(btoa(String.fromCharCode(...new Md5().update(data).digest()))).toBe(reference(data));
        const pieces = new Md5();
        for (let start = 0; start < length; start += 37) pieces.update(data.subarray(start, start + 37));
        expect(btoa(String.fromCharCode(...pieces.digest()))).toBe(reference(data));
    });

    it('reads a file larger than one slice', async () => {
        const data = bytes((4 << 20) + 12_345);
        expect(await fileMd5(new Blob([data]))).toBe(reference(data));
    });
});
