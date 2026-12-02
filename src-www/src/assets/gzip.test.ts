import { describe, expect, it } from 'vitest';
import { gunzip, gzip, isGzip } from './gzip';

describe('gzip', () => {
    it('round-trips and recognises compressed data', async () => {
        const data = new Float32Array(10000).map((_, i) => Math.sin(i / 50)).buffer;
        const z = await gzip(data);
        expect(isGzip(z)).toBe(true);
        expect(isGzip(data)).toBe(false);
        expect(z.byteLength).toBeLessThan(data.byteLength);
        expect(new Uint8Array(await gunzip(z))).toEqual(new Uint8Array(data));
    });
});
