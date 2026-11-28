import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { expandZips } from './importer';

describe('ZIP import', () => {
    it('unpacks model, material and textures, ignoring folders and macOS metadata', async () => {
        const zip = zipSync({
            'chair/chair.obj': strToU8('v 0 0 0\n'),
            'chair/chair.mtl': strToU8('newmtl wood\nmap_Kd textures/wood.jpg\n'),
            'chair/textures/wood.jpg': new Uint8Array([1, 2, 3]),
            '__MACOSX/chair/._chair.obj': new Uint8Array([0]),
        });
        const files = await expandZips([new File([zip as BlobPart], 'chair.zip'), new File(['x'], 'extra.png')]);
        expect(files.map(f => f.name).sort()).toEqual(['chair.mtl', 'chair.obj', 'extra.png', 'wood.jpg']);
        expect(await files.find(f => f.name === 'chair.mtl')!.text()).toContain('map_Kd');
    });

    it('reports a broken archive', async () => {
        await expect(expandZips([new File(['no zip'], 'broken.zip')])).rejects.toThrow(/ZIP/);
    });
});
