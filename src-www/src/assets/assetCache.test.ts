import { describe, expect, it } from 'vitest';
import { fileStamp, pruneCache, readCached, stampsOf, type CachedAsset, type CacheStorage } from './assetCache';

function memory(): CacheStorage & { map: Map<string, CachedAsset> } {
    const map = new Map<string, CachedAsset>();
    return {
        map,
        get: async id => map.get(id),
        put: async (id, v) => void map.set(id, v),
        delete: async id => void map.delete(id),
        keys: async () => [...map.keys()],
    };
}
const buf = (n: number) => new Uint8Array([n]).buffer;

describe('asset cache', () => {
    it('stamps need change time and size', () => {
        expect(fileStamp({ name: 'a.glb', modified: 5, size: 10 })).toBe('5-10');
        expect(fileStamp({ name: 'a.glb', size: 10 })).toBeNull();
        expect([...stampsOf([{ name: 'x1.glb', modified: 1, size: 2 }, { name: 'note.txt', modified: 1, size: 2 }, { name: 'x2.glb' }])]).toEqual([['x1', '1-2']]);
    });
    it('downloads once, then uses the copy until the file changes', async () => {
        const store = memory();
        let downloads = 0;
        const dl = async () => (downloads++, buf(downloads));
        expect((await readCached('m', '1-10', dl, store)).from).toBe('remote');
        expect((await readCached('m', '1-10', dl, store)).from).toBe('cache');
        expect(downloads).toBe(1);
        // new version in ioBroker
        const r = await readCached('m', '2-12', dl, store);
        expect(r.from).toBe('remote');
        expect(new Uint8Array(r.data!)[0]).toBe(2);
        expect(store.map.get('m')!.stamp).toBe('2-12');
    });
    it('without stamp nothing is cached; a failed download falls back to the last copy', async () => {
        const store = memory();
        await readCached('m', null, async () => buf(1), store);
        expect(store.map.size).toBe(0);
        await readCached('m', '1-1', async () => buf(1), store);
        expect((await readCached('m', '2-2', async () => null, store)).from).toBe('stale');
        expect((await readCached('n', '1-1', async () => null, store)).from).toBe('none');
    });
    it('prunes copies of deleted models', async () => {
        const store = memory();
        await store.put('a', { stamp: '1', data: buf(1) });
        await store.put('b', { stamp: '1', data: buf(1) });
        expect(await pruneCache(new Map([['a', '1']]), store)).toBe(1);
        expect([...store.map.keys()]).toEqual(['a']);
    });
});
